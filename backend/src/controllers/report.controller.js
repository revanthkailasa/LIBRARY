'use strict';

/**
 * Owner: Gampa Sai Pratheek
 * Reports controller: SQLite aggregate JOIN analytics and async fs/promises export listing.
 */
const fsp = require('node:fs/promises');
const path = require('node:path');
const { env } = require('../config/env');
const { getDb } = require('../db/sqlite');
const { generateOverdueCsvReport } = require('../streams/overdueExportStream');
const { sendSuccess } = require('../utils/response');

async function getCirculationReport(req, res) {
  const db = getDb();

  const summary = db
    .prepare(`
      SELECT
        (SELECT COUNT(*) FROM books) AS total_titles,
        (SELECT COUNT(*) FROM copies) AS total_copies,
        (SELECT COUNT(*) FROM copies WHERE status = 'available') AS available_copies,
        (SELECT COUNT(*) FROM members WHERE status = 'active' AND role = 'member') AS active_members,
        (SELECT COUNT(*) FROM loans WHERE returned_at IS NULL) AS active_loans,
        (SELECT COUNT(*) FROM loans WHERE returned_at IS NULL AND datetime(due_date) < datetime('now')) AS overdue_loans,
        (SELECT COUNT(*) FROM reservations WHERE status = 'pending') AS pending_reservations,
        (SELECT COALESCE(SUM(amount), 0) FROM fines WHERE status = 'unpaid') AS unpaid_fines_total
    `)
    .get();

  const topBorrowedBooks = db
    .prepare(`
      SELECT
        b.id,
        b.isbn,
        b.title,
        b.author,
        b.genre,
        b.times_borrowed,
        COUNT(l.id) AS recorded_loans
      FROM books b
      LEFT JOIN loans l ON l.book_id = b.id
      GROUP BY b.id
      ORDER BY b.times_borrowed DESC, recorded_loans DESC
      LIMIT 5
    `)
    .all();

  const genreBreakdown = db
    .prepare(`
      SELECT
        genre,
        COUNT(*) AS titles,
        SUM(total_copies) AS total_copies,
        SUM(available_copies) AS available_copies
      FROM books
      GROUP BY genre
      ORDER BY titles DESC
    `)
    .all();

  return sendSuccess(res, {
    message: 'Circulation analytics report retrieved.',
    data: {
      summary,
      topBorrowedBooks,
      genreBreakdown,
    },
  });
}

async function createOverdueExportJob(req, res) {
  const report = await generateOverdueCsvReport();
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Daily overdue report exported using Transform stream.',
    data: {
      fileName: report.fileName,
      filePath: report.relativePath,
      overdueCount: report.overdueCount,
      sizeBytes: report.sizeBytes,
    },
  });
}

/**
 * Lists generated CSV reports using fs/promises (async/await, non-blocking).
 */
async function listExportFiles(req, res) {
  await fsp.mkdir(env.exportDir, { recursive: true });
  const entries = await fsp.readdir(env.exportDir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.csv')) continue;
    const stats = await fsp.stat(path.join(env.exportDir, entry.name));
    files.push({
      fileName: entry.name,
      sizeBytes: stats.size,
      modifiedAt: stats.mtime.toISOString(),
    });
  }

  files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));

  return sendSuccess(res, {
    message: 'Generated CSV export files listed.',
    data: files,
  });
}

module.exports = { getCirculationReport, createOverdueExportJob, listExportFiles };
