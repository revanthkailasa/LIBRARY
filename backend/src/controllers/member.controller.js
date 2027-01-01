'use strict';

/**
 * Owner: Gurrampally Ganesh
 * Member management controller (SQLite parameterized queries + member summary JOIN endpoint).
 */
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { env } = require('../config/env');
const { getDb } = require('../db/sqlite');
const { isMongoConnected } = require('../db/mongo');
const CatalogMember = require('../models/Member');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

async function listMembers(req, res) {
  const { role, status, search, page, limit } = req.query;
  const db = getDb();

  const clauses = [];
  const params = [];

  if (role) {
    clauses.push('role = ?');
    params.push(role);
  }
  if (status) {
    clauses.push('status = ?');
    params.push(status);
  }
  if (search) {
    clauses.push('(lower(name) LIKE ? OR lower(email) LIKE ? OR lower(membership_number) LIKE ?)');
    const like = `%${search.toLowerCase()}%`;
    params.push(like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const totalItems = db.prepare(`SELECT COUNT(*) AS count FROM members ${whereSql}`).get(...params).count;
  const members = db
    .prepare(`
      SELECT id, name, email, role, membership_number, phone, status, created_at, updated_at
      FROM members
      ${whereSql}
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `)
    .all(...params, limit, offset);

  return sendSuccess(res, {
    message: 'Members retrieved successfully.',
    data: members,
    meta: {
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit) || 1,
    },
  });
}

async function getMemberById(req, res) {
  const db = getDb();
  const member = db
    .prepare('SELECT id, name, email, role, membership_number, phone, status, created_at, updated_at FROM members WHERE id = ?')
    .get(req.params.id);

  if (!member) {
    throw new AppError('Member not found.', 404, 'MEMBER_NOT_FOUND');
  }

  return sendSuccess(res, {
    message: 'Member retrieved successfully.',
    data: member,
  });
}

/**
 * SQLite JOIN endpoint: aggregates a member's active loans, reservations, and unpaid fines.
 */
async function getMemberSummary(req, res) {
  const memberId = req.params.id;
  const db = getDb();

  const member = db
    .prepare('SELECT id, name, email, role, membership_number, status FROM members WHERE id = ?')
    .get(memberId);

  if (!member) {
    throw new AppError('Member not found.', 404, 'MEMBER_NOT_FOUND');
  }

  const loans = db
    .prepare(`
      SELECT l.id AS loan_id, l.issued_at, l.due_date, l.returned_at, l.status,
             b.id AS book_id, b.title AS book_title, b.isbn, c.barcode AS copy_barcode
      FROM loans l
      INNER JOIN books b ON b.id = l.book_id
      INNER JOIN copies c ON c.id = l.copy_id
      WHERE l.member_id = ?
      ORDER BY l.issued_at DESC
    `)
    .all(memberId);

  const reservations = db
    .prepare(`
      SELECT r.id AS reservation_id, r.reserved_at, r.expires_at, r.status,
             b.id AS book_id, b.title AS book_title, b.author
      FROM reservations r
      INNER JOIN books b ON b.id = r.book_id
      WHERE r.member_id = ?
      ORDER BY r.reserved_at DESC
    `)
    .all(memberId);

  const fines = db
    .prepare(`
      SELECT f.id AS fine_id, f.amount, f.reason, f.status, f.issued_at, f.paid_at,
             l.id AS loan_id, b.title AS book_title
      FROM fines f
      INNER JOIN loans l ON l.id = f.loan_id
      INNER JOIN books b ON b.id = l.book_id
      WHERE f.member_id = ?
      ORDER BY f.issued_at DESC
    `)
    .all(memberId);

  const unpaidFineTotal = fines
    .filter((f) => f.status === 'unpaid')
    .reduce((sum, f) => sum + Number(f.amount), 0);

  return sendSuccess(res, {
    message: 'Member circulation summary retrieved.',
    data: {
      member,
      stats: {
        activeLoans: loans.filter((l) => l.status !== 'returned').length,
        totalLoans: loans.length,
        pendingReservations: reservations.filter((r) => r.status === 'pending').length,
        unpaidFineTotal: Number(unpaidFineTotal.toFixed(2)),
      },
      loans,
      reservations,
      fines,
    },
  });
}

async function createMember(req, res) {
  const { name, email, password, role, phone, membership_number } = req.body;
  const db = getDb();

  const existing = db.prepare('SELECT id FROM members WHERE email = ?').get(email);
  if (existing) {
    throw new AppError('A member with this email already exists.', 409, 'EMAIL_EXISTS');
  }

  const membershipNo =
    membership_number || `${role.slice(0, 3).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const passwordHash = await bcrypt.hash(password, env.bcryptSaltRounds);

  const info = db
    .prepare(`
      INSERT INTO members (name, email, password_hash, role, membership_number, phone, status)
      VALUES (?, ?, ?, ?, ?, ?, 'active')
    `)
    .run(name, email, passwordHash, role, membershipNo, phone || null);

  const member = db
    .prepare('SELECT id, name, email, role, membership_number, phone, status, created_at FROM members WHERE id = ?')
    .get(Number(info.lastInsertRowid));

  if (isMongoConnected()) {
    await CatalogMember.findOneAndUpdate(
      { email: member.email },
      {
        $set: {
          sqliteMemberId: member.id,
          name: member.name,
          email: member.email,
          membershipNumber: member.membership_number,
          role: member.role,
          status: member.status,
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Member created successfully.',
    data: member,
  });
}

async function updateMember(req, res) {
  const memberId = req.params.id;
  const db = getDb();

  const existing = db.prepare('SELECT id, role FROM members WHERE id = ?').get(memberId);
  if (!existing) {
    throw new AppError('Member not found.', 404, 'MEMBER_NOT_FOUND');
  }

  // Only admins can change roles or account statuses.
  if ((req.body.role !== undefined || req.body.status !== undefined) && req.user.role !== 'admin') {
    throw new AppError('Only administrators may modify member roles or account status.', 403, 'FORBIDDEN');
  }

  const fields = [];
  const params = [];

  for (const col of ['name', 'phone', 'role', 'status']) {
    if (req.body[col] !== undefined) {
      fields.push(`${col} = ?`);
      params.push(req.body[col]);
    }
  }
  fields.push("updated_at = datetime('now')");
  params.push(memberId);

  db.prepare(`UPDATE members SET ${fields.join(', ')} WHERE id = ?`).run(...params);

  const updated = db
    .prepare('SELECT id, name, email, role, membership_number, phone, status, created_at, updated_at FROM members WHERE id = ?')
    .get(memberId);

  if (isMongoConnected()) {
    await CatalogMember.findOneAndUpdate(
      { email: updated.email },
      { $set: { name: updated.name, role: updated.role, status: updated.status } },
    );
  }

  return sendSuccess(res, {
    message: 'Member updated successfully.',
    data: updated,
  });
}

async function deleteMember(req, res) {
  const memberId = req.params.id;
  const db = getDb();

  if (memberId === req.user.id) {
    throw new AppError('Administrators cannot delete their own active account.', 400, 'CANNOT_DELETE_SELF');
  }

  const existing = db.prepare('SELECT id, email FROM members WHERE id = ?').get(memberId);
  if (!existing) {
    throw new AppError('Member not found.', 404, 'MEMBER_NOT_FOUND');
  }

  const activeLoan = db
    .prepare("SELECT id FROM loans WHERE member_id = ? AND returned_at IS NULL LIMIT 1")
    .get(memberId);
  if (activeLoan) {
    throw new AppError('Cannot delete member with active unreturned loans.', 409, 'MEMBER_HAS_ACTIVE_LOANS');
  }

  db.prepare('DELETE FROM members WHERE id = ?').run(memberId);

  if (isMongoConnected()) {
    await CatalogMember.deleteOne({ email: existing.email });
  }

  return sendSuccess(res, {
    message: 'Member deleted successfully.',
    data: { id: memberId },
  });
}

module.exports = {
  listMembers,
  getMemberById,
  getMemberSummary,
  createMember,
  updateMember,
  deleteMember,
};
