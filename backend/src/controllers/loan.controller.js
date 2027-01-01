'use strict';

/**
 * Owner: Gampa Sai Pratheek
 * Loans controller:
 *   - SQLite JOIN endpoints listing loans & overdue loans with book/copy/member details
 *   - Atomic issue, renew, and return flows (auto-calculates overdue fines on return!)
 *   - Daily overdue CSV export via Transform stream pipeline
 *   - Optional MongoDB populate endpoint (/loans/catalog/recent)
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { pipeline } = require('node:stream/promises');
const { env } = require('../config/env');
const { getDb, syncBookCopyCounts, withTransaction } = require('../db/sqlite');
const { isMongoConnected } = require('../db/mongo');
const CatalogBook = require('../models/Book');
const CatalogMember = require('../models/Member');
const CatalogLoan = require('../models/Loan');
const {
  calculateDaysOverdue,
  createOverdueQueryReadable,
  createOverdueCsvTransform,
  generateOverdueCsvReport,
} = require('../streams/overdueExportStream');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

/**
 * SQLite JOIN endpoint: loans joined with books, copies, and members.
 */
async function listLoans(req, res) {
  const { status, member_id, book_id, page, limit } = req.query;
  const db = getDb();

  const clauses = [];
  const params = [];

  // Members may only view their own loans.
  if (req.user.role === 'member') {
    clauses.push('l.member_id = ?');
    params.push(req.user.id);
  } else if (member_id) {
    clauses.push('l.member_id = ?');
    params.push(member_id);
  }

  if (book_id) {
    clauses.push('l.book_id = ?');
    params.push(book_id);
  }

  if (status === 'overdue') {
    clauses.push("l.returned_at IS NULL AND datetime(l.due_date) < datetime('now')");
  } else if (status) {
    clauses.push('l.status = ?');
    params.push(status);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const totalItems = db
    .prepare(`SELECT COUNT(*) AS count FROM loans l ${whereSql}`)
    .get(...params).count;

  const rows = db
    .prepare(`
      SELECT
        l.id,
        l.copy_id,
        l.book_id,
        l.member_id,
        l.issued_by,
        l.issued_at,
        l.due_date,
        l.returned_at,
        l.renewals_count,
        CASE
          WHEN l.returned_at IS NULL AND datetime(l.due_date) < datetime('now') THEN 'overdue'
          ELSE l.status
        END AS status,
        b.isbn,
        b.title AS book_title,
        b.author AS book_author,
        c.barcode AS copy_barcode,
        c.shelf_location,
        m.name AS member_name,
        m.email AS member_email,
        m.membership_number
      FROM loans l
      INNER JOIN books b ON b.id = l.book_id
      INNER JOIN copies c ON c.id = l.copy_id
      INNER JOIN members m ON m.id = l.member_id
      ${whereSql}
      ORDER BY l.issued_at DESC
      LIMIT ? OFFSET ?
    `)
    .all(...params, limit, offset);

  return sendSuccess(res, {
    message: 'Loans retrieved successfully.',
    data: rows,
    meta: {
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit) || 1,
    },
  });
}

/**
 * SQLite JOIN endpoint: active overdue loans with computed days_overdue and estimated_fine.
 */
async function listOverdueLoans(req, res) {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        l.id AS loan_id,
        l.issued_at,
        l.due_date,
        b.id AS book_id,
        b.isbn,
        b.title AS book_title,
        b.author AS book_author,
        c.id AS copy_id,
        c.barcode AS copy_barcode,
        m.id AS member_id,
        m.name AS member_name,
        m.email AS member_email,
        m.membership_number
      FROM loans l
      INNER JOIN books b ON b.id = l.book_id
      INNER JOIN copies c ON c.id = l.copy_id
      INNER JOIN members m ON m.id = l.member_id
      WHERE l.returned_at IS NULL
        AND datetime(l.due_date) < datetime('now')
      ORDER BY l.due_date ASC
    `)
    .all()
    .map((row) => {
      const daysOverdue = calculateDaysOverdue(row.due_date);
      return {
        ...row,
        days_overdue: daysOverdue,
        estimated_fine: Number((daysOverdue * env.fineRatePerDay).toFixed(2)),
      };
    });

  return sendSuccess(res, {
    message: 'Overdue loans retrieved successfully.',
    data: rows,
    meta: { totalOverdue: rows.length, fineRatePerDay: env.fineRatePerDay },
  });
}

/**
 * MongoDB populate endpoint: returns loans referencing CatalogBook & CatalogMember documents.
 */
async function listMongoLoans(req, res) {
  if (!isMongoConnected()) {
    throw new AppError('MongoDB is not connected.', 503, 'MONGODB_UNAVAILABLE');
  }

  const loans = await CatalogLoan.find()
    .populate('book', 'title author isbn genre')
    .populate('member', 'name email membershipNumber role')
    .sort({ issuedAt: -1 })
    .limit(50)
    .lean();

  return sendSuccess(res, {
    message: 'Loans retrieved from MongoDB with populated references.',
    data: loans,
  });
}

async function getLoanById(req, res) {
  const db = getDb();
  const loan = db
    .prepare(`
      SELECT
        l.*,
        b.isbn, b.title AS book_title, b.author AS book_author,
        c.barcode AS copy_barcode, c.shelf_location,
        m.name AS member_name, m.email AS member_email, m.membership_number,
        s.name AS issued_by_name
      FROM loans l
      INNER JOIN books b ON b.id = l.book_id
      INNER JOIN copies c ON c.id = l.copy_id
      INNER JOIN members m ON m.id = l.member_id
      INNER JOIN members s ON s.id = l.issued_by
      WHERE l.id = ?
    `)
    .get(req.params.id);

  if (!loan) {
    throw new AppError('Loan not found.', 404, 'LOAN_NOT_FOUND');
  }

  if (req.user.role === 'member' && loan.member_id !== req.user.id) {
    throw new AppError('You can only view your own loan records.', 403, 'FORBIDDEN');
  }

  return sendSuccess(res, {
    message: 'Loan retrieved successfully.',
    data: loan,
  });
}

async function issueLoan(req, res) {
  const { copy_id, member_id, loan_days } = req.body;
  const durationDays = loan_days || env.defaultLoanDays;
  const dueDateIso = new Date(Date.now() + durationDays * 86400000).toISOString();

  const result = withTransaction((db) => {
    const member = db.prepare('SELECT id, name, email, status FROM members WHERE id = ?').get(member_id);
    if (!member) {
      throw new AppError('Member not found.', 404, 'MEMBER_NOT_FOUND');
    }
    if (member.status !== 'active') {
      throw new AppError(`Cannot issue book to member with status '${member.status}'.`, 409, 'MEMBER_NOT_ACTIVE');
    }

    const activeCount = db
      .prepare('SELECT COUNT(*) AS count FROM loans WHERE member_id = ? AND returned_at IS NULL')
      .get(member_id).count;
    if (activeCount >= env.maxActiveLoans) {
      throw new AppError(
        `Member has reached the maximum limit of ${env.maxActiveLoans} active loans.`,
        409,
        'LOAN_LIMIT_REACHED',
      );
    }

    const copy = db.prepare('SELECT id, book_id, barcode, status FROM copies WHERE id = ?').get(copy_id);
    if (!copy) {
      throw new AppError('Book copy not found.', 404, 'COPY_NOT_FOUND');
    }
    if (copy.status !== 'available') {
      throw new AppError(`Copy '${copy.barcode}' is currently '${copy.status}' and cannot be loaned.`, 409, 'COPY_UNAVAILABLE');
    }

    const info = db
      .prepare(`
        INSERT INTO loans (copy_id, book_id, member_id, issued_by, issued_at, due_date, status)
        VALUES (?, ?, ?, ?, datetime('now'), ?, 'active')
      `)
      .run(copy.id, copy.book_id, member_id, req.user.id, dueDateIso);

    db.prepare("UPDATE copies SET status = 'loaned', updated_at = datetime('now') WHERE id = ?").run(copy.id);
    db.prepare("UPDATE books SET times_borrowed = times_borrowed + 1, updated_at = datetime('now') WHERE id = ?").run(copy.book_id);
    syncBookCopyCounts(copy.book_id);

    // Fulfill any pending reservation by this member for the same book.
    db.prepare(`
      UPDATE reservations
      SET status = 'fulfilled', updated_at = datetime('now')
      WHERE book_id = ? AND member_id = ? AND status = 'pending'
    `).run(copy.book_id, member_id);

    const loanId = Number(info.lastInsertRowid);
    const loan = db
      .prepare(`
        SELECT l.*, b.isbn, b.title AS book_title, b.total_copies, b.available_copies, b.times_borrowed,
               c.barcode AS copy_barcode, m.email AS member_email
        FROM loans l
        INNER JOIN books b ON b.id = l.book_id
        INNER JOIN copies c ON c.id = l.copy_id
        INNER JOIN members m ON m.id = l.member_id
        WHERE l.id = ?
      `)
      .get(loanId);

    return loan;
  });

  if (isMongoConnected()) {
    const [mongoBook, mongoMember] = await Promise.all([
      CatalogBook.findOneAndUpdate(
        { isbn: result.isbn },
        {
          $set: {
            totalCopies: result.total_copies,
            availableCopies: result.available_copies,
            popularityScore: result.times_borrowed,
          },
        },
        { new: true },
      ),
      CatalogMember.findOne({ email: result.member_email }),
    ]);

    if (mongoBook && mongoMember) {
      await CatalogLoan.findOneAndUpdate(
        { sqliteLoanId: result.id },
        {
          $set: {
            sqliteLoanId: result.id,
            book: mongoBook._id,
            member: mongoMember._id,
            copyBarcode: result.copy_barcode,
            issuedAt: new Date(result.issued_at),
            dueDate: new Date(result.due_date),
            status: 'active',
          },
        },
        { upsert: true, new: true },
      );
    }
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Book copy issued successfully.',
    data: result,
  });
}

async function renewLoan(req, res) {
  const loanId = req.params.id;
  const { extra_days } = req.body;

  const updated = withTransaction((db) => {
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
    if (!loan) {
      throw new AppError('Loan not found.', 404, 'LOAN_NOT_FOUND');
    }
    if (loan.returned_at) {
      throw new AppError('Cannot renew a loan that has already been returned.', 409, 'LOAN_ALREADY_RETURNED');
    }
    if (loan.renewals_count >= 2) {
      throw new AppError('Maximum renewal limit (2) reached for this loan.', 409, 'RENEWAL_LIMIT_REACHED');
    }

    const baseTime = Math.max(Date.parse(loan.due_date), Date.now());
    const newDueDate = new Date(baseTime + extra_days * 86400000).toISOString();

    db.prepare(`
      UPDATE loans
      SET due_date = ?, renewals_count = renewals_count + 1, status = 'active', updated_at = datetime('now')
      WHERE id = ?
    `).run(newDueDate, loanId);

    return {
      previousDueDate: loan.due_date,
      loan: db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId),
    };
  });

  if (isMongoConnected()) {
    await CatalogLoan.findOneAndUpdate(
      { sqliteLoanId: loanId },
      {
        $set: { dueDate: new Date(updated.loan.due_date), status: 'active' },
        $push: {
          renewalHistory: {
            previousDueDate: new Date(updated.previousDueDate),
            newDueDate: new Date(updated.loan.due_date),
            renewedAt: new Date(),
          },
        },
      },
    );
  }

  return sendSuccess(res, {
    message: `Loan renewed by ${extra_days} days.`,
    data: updated.loan,
  });
}

async function returnLoan(req, res) {
  const loanId = req.params.id;

  const result = withTransaction((db) => {
    const loan = db
      .prepare(`
        SELECT l.*, b.isbn, b.title AS book_title
        FROM loans l
        INNER JOIN books b ON b.id = l.book_id
        WHERE l.id = ?
      `)
      .get(loanId);

    if (!loan) {
      throw new AppError('Loan not found.', 404, 'LOAN_NOT_FOUND');
    }
    if (loan.returned_at) {
      throw new AppError('This loan has already been returned.', 409, 'LOAN_ALREADY_RETURNED');
    }

    const returnedAtIso = new Date().toISOString();
    const daysOverdue = calculateDaysOverdue(loan.due_date);

    db.prepare(`
      UPDATE loans
      SET returned_at = ?, status = 'returned', updated_at = datetime('now')
      WHERE id = ?
    `).run(returnedAtIso, loanId);

    db.prepare("UPDATE copies SET status = 'available', updated_at = datetime('now') WHERE id = ?").run(loan.copy_id);
    syncBookCopyCounts(loan.book_id);

    let generatedFine = null;
    if (daysOverdue > 0) {
      const fineAmount = Number((daysOverdue * env.fineRatePerDay).toFixed(2));
      const fineInfo = db
        .prepare(`
          INSERT INTO fines (loan_id, member_id, amount, reason, status, issued_at)
          VALUES (?, ?, ?, ?, 'unpaid', datetime('now'))
        `)
        .run(
          loanId,
          loan.member_id,
          fineAmount,
          `Late return fine for "${loan.book_title}" (${daysOverdue} day(s) overdue @ ${env.fineRatePerDay}/day)`,
        );
      generatedFine = db.prepare('SELECT * FROM fines WHERE id = ?').get(Number(fineInfo.lastInsertRowid));
    }

    const bookCounts = db.prepare('SELECT total_copies, available_copies FROM books WHERE id = ?').get(loan.book_id);
    const updatedLoan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);

    return { updatedLoan, generatedFine, daysOverdue, isbn: loan.isbn, bookCounts };
  });

  if (isMongoConnected()) {
    await Promise.all([
      CatalogBook.findOneAndUpdate(
        { isbn: result.isbn },
        {
          $set: {
            totalCopies: result.bookCounts.total_copies,
            availableCopies: result.bookCounts.available_copies,
          },
        },
      ),
      CatalogLoan.findOneAndUpdate(
        { sqliteLoanId: loanId },
        { $set: { status: 'returned', returnedAt: new Date(result.updatedLoan.returned_at) } },
      ),
    ]);
  }

  return sendSuccess(res, {
    message: result.generatedFine
      ? `Book returned (${result.daysOverdue} day(s) overdue). Fine issued automatically.`
      : 'Book returned on time.',
    data: {
      loan: result.updatedLoan,
      daysOverdue: result.daysOverdue,
      fineIssued: result.generatedFine,
    },
  });
}

/**
 * Streams overdue loans daily CSV report both to disk (exports/overdue-loans-YYYY-MM-DD.csv)
 * and straight to the HTTP client when ?download=true.
 */
async function exportOverdueLoansCsv(req, res) {
  const wantsDownload = req.query.download === 'true';

  if (wantsDownload) {
    const report = await generateOverdueCsvReport();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${report.fileName}"`);
    await pipeline(fs.createReadStream(report.filePath), res);
    return;
  }

  const report = await generateOverdueCsvReport();
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Daily overdue loans CSV report generated successfully.',
    data: {
      fileName: report.fileName,
      filePath: report.relativePath,
      overdueCount: report.overdueCount,
      sizeBytes: report.sizeBytes,
      downloadUrl: '/loans/export/overdue?download=true',
    },
  });
}

/**
 * Alternative live stream endpoint that writes CSV directly to response via pipeline().
 */
async function streamOverdueLoansInline(req, res) {
  const fileName = `overdue-loans-${new Date().toISOString().slice(0, 10)}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  await pipeline(createOverdueQueryReadable(), createOverdueCsvTransform(), res);
}

module.exports = {
  listLoans,
  listOverdueLoans,
  listMongoLoans,
  getLoanById,
  issueLoan,
  renewLoan,
  returnLoan,
  exportOverdueLoansCsv,
  streamOverdueLoansInline,
};
