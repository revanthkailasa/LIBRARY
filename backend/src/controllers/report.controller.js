'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const { env } = require('../config/env');
const CatalogBook = require('../models/Book');
const CatalogCopy = require('../models/Copy');
const CatalogFine = require('../models/Fine');
const CatalogLoan = require('../models/Loan');
const CatalogMember = require('../models/Member');
const CatalogReservation = require('../models/Reservation');
const { generateOverdueCsvReport } = require('../streams/overdueExportStream');
const { sendSuccess } = require('../utils/response');

async function getCirculationReport(req, res) {
  const now = new Date();
  const [
    totalTitles,
    totalCopies,
    availableCopies,
    activeMembers,
    activeLoans,
    overdueLoans,
    pendingReservations,
    unpaidFines,
    topBooks,
    loanCounts,
    genreBreakdown,
  ] = await Promise.all([
    CatalogBook.countDocuments(),
    CatalogCopy.countDocuments(),
    CatalogCopy.countDocuments({ status: 'available' }),
    CatalogMember.countDocuments({ status: 'active', role: 'member' }),
    CatalogLoan.countDocuments({ returnedAt: null }),
    CatalogLoan.countDocuments({ returnedAt: null, dueDate: { $lt: now } }),
    CatalogReservation.countDocuments({ status: 'pending' }),
    CatalogFine.aggregate([
      { $match: { status: 'unpaid' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
    CatalogBook.find().sort({ timesBorrowed: -1, popularityScore: -1 }).limit(5),
    CatalogLoan.aggregate([{ $group: { _id: '$bookId', recordedLoans: { $sum: 1 } } }]),
    CatalogBook.aggregate([
      {
        $group: {
          _id: '$genre',
          titles: { $sum: 1 },
          total_copies: { $sum: '$totalCopies' },
          available_copies: { $sum: '$availableCopies' },
        },
      },
      { $sort: { titles: -1, _id: 1 } },
    ]),
  ]);
  const recordedLoansByBook = new Map(loanCounts.map((entry) => [entry._id, entry.recordedLoans]));

  return sendSuccess(res, {
    message: 'Circulation analytics report retrieved.',
    data: {
      summary: {
        total_titles: totalTitles,
        total_copies: totalCopies,
        available_copies: availableCopies,
        active_members: activeMembers,
        active_loans: activeLoans,
        overdue_loans: overdueLoans,
        pending_reservations: pendingReservations,
        unpaid_fines_total: Number((unpaidFines[0]?.total || 0).toFixed(2)),
      },
      topBorrowedBooks: topBooks.map((book) => ({
        id: book.libraryId,
        isbn: book.isbn,
        title: book.title,
        author: book.author,
        genre: book.genre,
        times_borrowed: book.timesBorrowed,
        recorded_loans: recordedLoansByBook.get(book.libraryId) || 0,
      })),
      genreBreakdown: genreBreakdown.map((genre) => ({
        genre: genre._id,
        titles: genre.titles,
        total_copies: genre.total_copies,
        available_copies: genre.available_copies,
      })),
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
