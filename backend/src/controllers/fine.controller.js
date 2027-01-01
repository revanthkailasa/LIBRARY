'use strict';

/**
 * Owner: Kailasa Revanth
 * Fines controller (SQLite JOIN with loans, books, and members; RBAC protects waiver/creation).
 */
const { getDb } = require('../db/sqlite');
const { isMongoConnected } = require('../db/mongo');
const CatalogLoan = require('../models/Loan');
const CatalogMember = require('../models/Member');
const CatalogFine = require('../models/Fine');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

async function listFines(req, res) {
  const { status, member_id, page, limit } = req.query;
  const db = getDb();

  const clauses = [];
  const params = [];

  if (req.user.role === 'member') {
    clauses.push('f.member_id = ?');
    params.push(req.user.id);
  } else if (member_id) {
    clauses.push('f.member_id = ?');
    params.push(member_id);
  }

  if (status) {
    clauses.push('f.status = ?');
    params.push(status);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const totalItems = db
    .prepare(`SELECT COUNT(*) AS count FROM fines f ${whereSql}`)
    .get(...params).count;

  const fines = db
    .prepare(`
      SELECT
        f.id,
        f.loan_id,
        f.member_id,
        f.amount,
        f.reason,
        f.status,
        f.issued_at,
        f.paid_at,
        l.due_date,
        l.returned_at,
        b.title AS book_title,
        b.isbn,
        m.name AS member_name,
        m.email AS member_email,
        m.membership_number
      FROM fines f
      INNER JOIN loans l ON l.id = f.loan_id
      INNER JOIN books b ON b.id = l.book_id
      INNER JOIN members m ON m.id = f.member_id
      ${whereSql}
      ORDER BY f.issued_at DESC
      LIMIT ? OFFSET ?
    `)
    .all(...params, limit, offset);

  const unpaidSummary = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM fines f ${whereSql}${whereSql ? ' AND ' : 'WHERE '}f.status = 'unpaid'`)
    .get(...params);

  return sendSuccess(res, {
    message: 'Fines retrieved successfully.',
    data: fines,
    meta: {
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit) || 1,
      unpaidAmountTotal: Number(Number(unpaidSummary.total || 0).toFixed(2)),
    },
  });
}

async function getFineById(req, res) {
  const db = getDb();
  const fine = db
    .prepare(`
      SELECT
        f.*,
        l.due_date, l.returned_at,
        b.title AS book_title, b.isbn,
        m.name AS member_name, m.email AS member_email
      FROM fines f
      INNER JOIN loans l ON l.id = f.loan_id
      INNER JOIN books b ON b.id = l.book_id
      INNER JOIN members m ON m.id = f.member_id
      WHERE f.id = ?
    `)
    .get(req.params.id);

  if (!fine) {
    throw new AppError('Fine not found.', 404, 'FINE_NOT_FOUND');
  }

  if (req.user.role === 'member' && fine.member_id !== req.user.id) {
    throw new AppError('You can only view your own fines.', 403, 'FORBIDDEN');
  }

  return sendSuccess(res, {
    message: 'Fine retrieved successfully.',
    data: fine,
  });
}

async function createFine(req, res) {
  const { loan_id, amount, reason } = req.body;
  const db = getDb();

  const loan = db
    .prepare(`
      SELECT l.id, l.member_id, m.email AS member_email
      FROM loans l
      INNER JOIN members m ON m.id = l.member_id
      WHERE l.id = ?
    `)
    .get(loan_id);

  if (!loan) {
    throw new AppError('Referenced loan not found.', 404, 'LOAN_NOT_FOUND');
  }

  const info = db
    .prepare(`
      INSERT INTO fines (loan_id, member_id, amount, reason, status, issued_at)
      VALUES (?, ?, ?, ?, 'unpaid', datetime('now'))
    `)
    .run(loan_id, loan.member_id, amount, reason);

  const created = db.prepare('SELECT * FROM fines WHERE id = ?').get(Number(info.lastInsertRowid));

  if (isMongoConnected()) {
    const [mongoLoan, mongoMember] = await Promise.all([
      CatalogLoan.findOne({ sqliteLoanId: loan_id }),
      CatalogMember.findOne({ email: loan.member_email }),
    ]);
    if (mongoLoan && mongoMember) {
      await CatalogFine.findOneAndUpdate(
        { sqliteFineId: created.id },
        {
          $set: {
            sqliteFineId: created.id,
            loan: mongoLoan._id,
            member: mongoMember._id,
            amount: created.amount,
            reason: created.reason,
            status: created.status,
          },
        },
        { upsert: true, new: true },
      );
    }
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Fine created successfully.',
    data: created,
  });
}

async function updateFineStatus(req, res) {
  const fineId = req.params.id;
  const { status, reason } = req.body;
  const db = getDb();

  const existing = db.prepare('SELECT * FROM fines WHERE id = ?').get(fineId);
  if (!existing) {
    throw new AppError('Fine not found.', 404, 'FINE_NOT_FOUND');
  }

  if (status === 'waived' && req.user.role !== 'admin') {
    throw new AppError('Only administrators are permitted to waive fines.', 403, 'FORBIDDEN');
  }

  if (existing.status === status) {
    throw new AppError(`Fine is already marked as '${status}'.`, 409, 'FINE_STATUS_UNCHANGED');
  }

  const paidAt = status === 'paid' ? new Date().toISOString() : existing.paid_at;
  db.prepare(`
    UPDATE fines
    SET status = ?, paid_at = ?, reason = COALESCE(?, reason), updated_at = datetime('now')
    WHERE id = ?
  `).run(status, paidAt, reason || null, fineId);

  const updated = db.prepare('SELECT * FROM fines WHERE id = ?').get(fineId);

  if (isMongoConnected()) {
    await CatalogFine.findOneAndUpdate(
      { sqliteFineId: fineId },
      { $set: { status: updated.status, paidAt: updated.paid_at ? new Date(updated.paid_at) : null } },
    );
  }

  return sendSuccess(res, {
    message: `Fine marked as '${status}'.`,
    data: updated,
  });
}

module.exports = { listFines, getFineById, createFine, updateFineStatus };
