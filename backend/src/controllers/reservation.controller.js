'use strict';

/**
 * Owner: Kailasa Revanth
 * Reservations controller (SQLite JOIN with books & members, strict member ownership checks).
 */
const { env } = require('../config/env');
const { getDb } = require('../db/sqlite');
const { isMongoConnected } = require('../db/mongo');
const CatalogBook = require('../models/Book');
const CatalogMember = require('../models/Member');
const CatalogReservation = require('../models/Reservation');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

async function listReservations(req, res) {
  const { status, book_id, member_id, page, limit } = req.query;
  const db = getDb();

  const clauses = [];
  const params = [];

  if (req.user.role === 'member') {
    clauses.push('r.member_id = ?');
    params.push(req.user.id);
  } else if (member_id) {
    clauses.push('r.member_id = ?');
    params.push(member_id);
  }

  if (status) {
    clauses.push('r.status = ?');
    params.push(status);
  }
  if (book_id) {
    clauses.push('r.book_id = ?');
    params.push(book_id);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const totalItems = db
    .prepare(`SELECT COUNT(*) AS count FROM reservations r ${whereSql}`)
    .get(...params).count;

  const reservations = db
    .prepare(`
      SELECT
        r.id,
        r.book_id,
        r.member_id,
        r.reserved_at,
        r.expires_at,
        r.status,
        r.notes,
        b.isbn,
        b.title AS book_title,
        b.author AS book_author,
        b.available_copies,
        m.name AS member_name,
        m.email AS member_email,
        m.membership_number
      FROM reservations r
      INNER JOIN books b ON b.id = r.book_id
      INNER JOIN members m ON m.id = r.member_id
      ${whereSql}
      ORDER BY r.reserved_at DESC
      LIMIT ? OFFSET ?
    `)
    .all(...params, limit, offset);

  return sendSuccess(res, {
    message: 'Reservations retrieved successfully.',
    data: reservations,
    meta: {
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit) || 1,
    },
  });
}

async function getReservationById(req, res) {
  const db = getDb();
  const reservation = db
    .prepare(`
      SELECT
        r.*,
        b.isbn, b.title AS book_title, b.author AS book_author,
        m.name AS member_name, m.email AS member_email, m.membership_number
      FROM reservations r
      INNER JOIN books b ON b.id = r.book_id
      INNER JOIN members m ON m.id = r.member_id
      WHERE r.id = ?
    `)
    .get(req.params.id);

  if (!reservation) {
    throw new AppError('Reservation not found.', 404, 'RESERVATION_NOT_FOUND');
  }

  if (req.user.role === 'member' && reservation.member_id !== req.user.id) {
    throw new AppError('You can only view your own reservations.', 403, 'FORBIDDEN');
  }

  return sendSuccess(res, {
    message: 'Reservation retrieved successfully.',
    data: reservation,
  });
}

async function createReservation(req, res) {
  const { book_id, notes } = req.body;
  const targetMemberId = req.user.role === 'member' ? req.user.id : req.body.member_id || req.user.id;
  const db = getDb();

  const book = db.prepare('SELECT id, isbn, title FROM books WHERE id = ?').get(book_id);
  if (!book) {
    throw new AppError('Referenced book not found.', 404, 'BOOK_NOT_FOUND');
  }

  const member = db.prepare('SELECT id, email, status FROM members WHERE id = ?').get(targetMemberId);
  if (!member) {
    throw new AppError('Referenced member not found.', 404, 'MEMBER_NOT_FOUND');
  }
  if (member.status !== 'active') {
    throw new AppError(`Cannot create reservation for ${member.status} member.`, 409, 'MEMBER_NOT_ACTIVE');
  }

  const duplicate = db
    .prepare("SELECT id FROM reservations WHERE book_id = ? AND member_id = ? AND status = 'pending'")
    .get(book_id, targetMemberId);
  if (duplicate) {
    throw new AppError('An active reservation for this book already exists for this member.', 409, 'DUPLICATE_RESERVATION');
  }

  const expiresAtIso = new Date(Date.now() + env.reservationHoldDays * 86400000).toISOString();

  const info = db
    .prepare(`
      INSERT INTO reservations (book_id, member_id, reserved_at, expires_at, status, notes)
      VALUES (?, ?, datetime('now'), ?, 'pending', ?)
    `)
    .run(book_id, targetMemberId, expiresAtIso, notes || null);

  const created = db
    .prepare(`
      SELECT r.*, b.title AS book_title, b.isbn, m.name AS member_name, m.email AS member_email
      FROM reservations r
      INNER JOIN books b ON b.id = r.book_id
      INNER JOIN members m ON m.id = r.member_id
      WHERE r.id = ?
    `)
    .get(Number(info.lastInsertRowid));

  if (isMongoConnected()) {
    const [mongoBook, mongoMember] = await Promise.all([
      CatalogBook.findOne({ isbn: book.isbn }),
      CatalogMember.findOne({ email: member.email }),
    ]);
    if (mongoBook && mongoMember) {
      await CatalogReservation.findOneAndUpdate(
        { sqliteReservationId: created.id },
        {
          $set: {
            sqliteReservationId: created.id,
            book: mongoBook._id,
            member: mongoMember._id,
            reservedAt: new Date(created.reserved_at),
            expiresAt: new Date(created.expires_at),
            status: 'pending',
            notes: created.notes || '',
          },
        },
        { upsert: true, new: true },
      );
    }
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Reservation placed successfully.',
    data: created,
  });
}

async function updateReservation(req, res) {
  const reservationId = req.params.id;
  const { status, notes } = req.body;
  const db = getDb();

  const existing = db.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
  if (!existing) {
    throw new AppError('Reservation not found.', 404, 'RESERVATION_NOT_FOUND');
  }

  // Members can only cancel their own pending reservations.
  if (req.user.role === 'member') {
    if (existing.member_id !== req.user.id) {
      throw new AppError('You can only modify your own reservations.', 403, 'FORBIDDEN');
    }
    if (status !== 'cancelled') {
      throw new AppError('Members may only cancel their own reservations.', 403, 'FORBIDDEN');
    }
  }

  db.prepare(`
    UPDATE reservations
    SET status = ?, notes = COALESCE(?, notes), updated_at = datetime('now')
    WHERE id = ?
  `).run(status, notes || null, reservationId);

  const updated = db.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);

  if (isMongoConnected()) {
    await CatalogReservation.findOneAndUpdate(
      { sqliteReservationId: reservationId },
      { $set: { status: updated.status, notes: updated.notes || '' } },
    );
  }

  return sendSuccess(res, {
    message: 'Reservation updated successfully.',
    data: updated,
  });
}

async function deleteReservation(req, res) {
  const reservationId = req.params.id;
  const db = getDb();

  const existing = db.prepare('SELECT id, member_id FROM reservations WHERE id = ?').get(reservationId);
  if (!existing) {
    throw new AppError('Reservation not found.', 404, 'RESERVATION_NOT_FOUND');
  }

  if (req.user.role === 'member' && existing.member_id !== req.user.id) {
    throw new AppError('You can only delete your own reservations.', 403, 'FORBIDDEN');
  }

  db.prepare('DELETE FROM reservations WHERE id = ?').run(reservationId);

  if (isMongoConnected()) {
    await CatalogReservation.deleteOne({ sqliteReservationId: reservationId });
  }

  return sendSuccess(res, {
    message: 'Reservation deleted successfully.',
    data: { id: reservationId },
  });
}

module.exports = {
  listReservations,
  getReservationById,
  createReservation,
  updateReservation,
  deleteReservation,
};
