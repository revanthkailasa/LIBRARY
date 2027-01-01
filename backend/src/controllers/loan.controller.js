'use strict';

const fs = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { env } = require('../config/env');
const CatalogBook = require('../models/Book');
const CatalogCopy = require('../models/Copy');
const CatalogFine = require('../models/Fine');
const CatalogLoan = require('../models/Loan');
const CatalogMember = require('../models/Member');
const CatalogReservation = require('../models/Reservation');
const { nextLibraryId, syncBookCopyCounts, withMongoTransaction } = require('../db/mongoData');
const {
  fineToApi,
  loanToApi,
  paginate,
} = require('../utils/mongoSerialize');
const {
  calculateDaysOverdue,
  createOverdueQueryReadable,
  createOverdueCsvTransform,
  generateOverdueCsvReport,
} = require('../streams/overdueExportStream');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

async function listLoans(req, res) {
  const { status, member_id, book_id, page, limit } = req.query;
  const filter = {};
  if (req.user.role === 'member') {
    filter.memberId = req.user.id;
  } else if (member_id) {
    filter.memberId = member_id;
  }
  if (book_id) filter.bookId = book_id;
  if (status === 'overdue') {
    filter.returnedAt = null;
    filter.dueDate = { $lt: new Date() };
  } else if (status) {
    filter.status = status;
  }

  const [loans, totalItems] = await Promise.all([
    CatalogLoan.find(filter)
      .populate('book copy member issuedBy')
      .sort({ issuedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    CatalogLoan.countDocuments(filter),
  ]);
  return sendSuccess(res, {
    message: 'Loans retrieved successfully.',
    data: loans.map((loan) => loanToApi(loan, {
      book: loan.book,
      copy: loan.copy,
      member: loan.member,
      issuer: loan.issuedBy,
    })),
    meta: paginate(page, limit, totalItems),
  });
}

async function listOverdueLoans(req, res) {
  const loans = await CatalogLoan.find({ returnedAt: null, dueDate: { $lt: new Date() } })
    .populate('book copy member')
    .sort({ dueDate: 1 });
  const rows = loans.map((loan) => {
    const daysOverdue = calculateDaysOverdue(loan.dueDate);
    return {
      ...loanToApi(loan, { book: loan.book, copy: loan.copy, member: loan.member }),
      loan_id: loan.libraryId,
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

async function listMongoLoans(req, res) {
  const loans = await CatalogLoan.find()
    .populate('book member')
    .sort({ issuedAt: -1 })
    .limit(50);
  return sendSuccess(res, {
    message: 'Loans retrieved from MongoDB with populated references.',
    data: loans.map((loan) => loanToApi(loan, { book: loan.book, member: loan.member })),
  });
}

async function getLoanById(req, res) {
  const loan = await CatalogLoan.findOne({ libraryId: Number(req.params.id) })
    .populate('book copy member issuedBy');
  if (!loan) {
    throw new AppError('Loan not found.', 404, 'LOAN_NOT_FOUND');
  }
  if (req.user.role === 'member' && loan.memberId !== req.user.id) {
    throw new AppError('You can only view your own loan records.', 403, 'FORBIDDEN');
  }
  return sendSuccess(res, {
    message: 'Loan retrieved successfully.',
    data: loanToApi(loan, {
      book: loan.book,
      copy: loan.copy,
      member: loan.member,
      issuer: loan.issuedBy,
    }),
  });
}

async function issueLoan(req, res) {
  const { copy_id, member_id, loan_days } = req.body;
  const durationDays = loan_days || env.defaultLoanDays;
  const dueDate = new Date(Date.now() + durationDays * 86400000);

  const result = await withMongoTransaction(async (session) => {
    const member = await CatalogMember.findOne({ libraryId: member_id }).session(session);
    if (!member) {
      throw new AppError('Member not found.', 404, 'MEMBER_NOT_FOUND');
    }
    if (member.status !== 'active') {
      throw new AppError(`Cannot issue book to member with status '${member.status}'.`, 409, 'MEMBER_NOT_ACTIVE');
    }
    const copy = await CatalogCopy.findOne({ libraryId: copy_id }).session(session);
    const issuer = await CatalogMember.findOne({ libraryId: req.user.id }).session(session);
    const activeCount = await CatalogLoan.countDocuments({ memberId: member_id, returnedAt: null }).session(session);
    if (activeCount >= env.maxActiveLoans) {
      throw new AppError(`Member has reached the maximum limit of ${env.maxActiveLoans} active loans.`, 409, 'LOAN_LIMIT_REACHED');
    }
    if (!copy) {
      throw new AppError('Book copy not found.', 404, 'COPY_NOT_FOUND');
    }
    if (copy.status !== 'available') {
      throw new AppError(`Copy '${copy.barcode}' is currently '${copy.status}' and cannot be loaned.`, 409, 'COPY_UNAVAILABLE');
    }
    if (!issuer) {
      throw new AppError('Issuing account was not found.', 401, 'USER_NOT_FOUND');
    }
    const book = await CatalogBook.findOne({ libraryId: copy.bookId }).session(session);
    if (!book) {
      throw new AppError('Book not found for the selected copy.', 404, 'BOOK_NOT_FOUND');
    }

    copy.status = 'loaned';
    await copy.save({ session });
    book.timesBorrowed += 1;
    book.popularityScore = book.timesBorrowed;
    await book.save({ session });
    await syncBookCopyCounts(book.libraryId, session);
    await CatalogReservation.updateMany(
      { bookId: book.libraryId, memberId: member.libraryId, status: 'pending' },
      { $set: { status: 'fulfilled' } },
      { session },
    );

    const libraryId = await nextLibraryId('loans', session);
    const [loan] = await CatalogLoan.create(
      [{
        libraryId,
        copy: copy._id,
        copyId: copy.libraryId,
        book: book._id,
        bookId: book.libraryId,
        member: member._id,
        memberId: member.libraryId,
        issuedBy: issuer._id,
        issuedById: issuer.libraryId,
        copyBarcode: copy.barcode,
        issuedAt: new Date(),
        dueDate,
        status: 'active',
      }],
      { session },
    );
    return { loan, book, copy, member, issuer };
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Book copy issued successfully.',
    data: loanToApi(result.loan, {
      book: result.book,
      copy: result.copy,
      member: result.member,
      issuer: result.issuer,
    }),
  });
}

async function renewLoan(req, res) {
  const loanId = Number(req.params.id);
  const { extra_days } = req.body;
  const loan = await withMongoTransaction(async (session) => {
    const existing = await CatalogLoan.findOne({ libraryId: loanId }).session(session);
    if (!existing) {
      throw new AppError('Loan not found.', 404, 'LOAN_NOT_FOUND');
    }
    if (existing.returnedAt) {
      throw new AppError('Cannot renew a loan that has already been returned.', 409, 'LOAN_ALREADY_RETURNED');
    }
    if (existing.renewalsCount >= 2) {
      throw new AppError('Maximum renewal limit (2) reached for this loan.', 409, 'RENEWAL_LIMIT_REACHED');
    }

    const previousDueDate = existing.dueDate;
    const newDueDate = new Date(Math.max(previousDueDate.getTime(), Date.now()) + extra_days * 86400000);
    existing.dueDate = newDueDate;
    existing.renewalsCount += 1;
    existing.status = 'active';
    existing.renewalHistory.push({
      previousDueDate,
      newDueDate,
      renewedAt: new Date(),
    });
    await existing.save({ session });
    return existing;
  });

  return sendSuccess(res, {
    message: `Loan renewed by ${extra_days} days.`,
    data: loanToApi(loan),
  });
}

async function returnLoan(req, res) {
  const loanId = Number(req.params.id);
  const result = await withMongoTransaction(async (session) => {
    const loan = await CatalogLoan.findOne({ libraryId: loanId }).session(session);
    if (!loan) {
      throw new AppError('Loan not found.', 404, 'LOAN_NOT_FOUND');
    }
    if (loan.returnedAt) {
      throw new AppError('This loan has already been returned.', 409, 'LOAN_ALREADY_RETURNED');
    }
    const book = await CatalogBook.findOne({ libraryId: loan.bookId }).session(session);
    const copy = await CatalogCopy.findOne({ libraryId: loan.copyId }).session(session);
    if (!book || !copy) {
      throw new AppError('Loan is missing its book or copy record.', 409, 'LOAN_DATA_INVALID');
    }

    const returnedAt = new Date();
    const daysOverdue = calculateDaysOverdue(loan.dueDate);
    loan.returnedAt = returnedAt;
    loan.status = 'returned';
    await loan.save({ session });

    copy.status = 'available';
    await copy.save({ session });
    await syncBookCopyCounts(book.libraryId, session);

    let generatedFine = null;
    if (daysOverdue > 0) {
      const fineAmount = Number((daysOverdue * env.fineRatePerDay).toFixed(2));
      const libraryId = await nextLibraryId('fines', session);
      [generatedFine] = await CatalogFine.create(
        [{
          libraryId,
          loanId: loan.libraryId,
          loan: loan._id,
          memberId: loan.memberId,
          member: loan.member,
          amount: fineAmount,
          reason: `Late return fine for "${book.title}" (${daysOverdue} day(s) overdue @ ${env.fineRatePerDay}/day)`,
          status: 'unpaid',
        }],
        { session },
      );
    }
    return { loan, book, copy, daysOverdue, generatedFine };
  });

  return sendSuccess(res, {
    message: result.generatedFine
      ? `Book returned (${result.daysOverdue} day(s) overdue). Fine issued automatically.`
      : 'Book returned on time.',
    data: {
      loan: loanToApi(result.loan, { book: result.book, copy: result.copy }),
      daysOverdue: result.daysOverdue,
      fineIssued: result.generatedFine
        ? fineToApi(result.generatedFine, { loan: result.loan, book: result.book })
        : null,
    },
  });
}

async function exportOverdueLoansCsv(req, res) {
  const report = await generateOverdueCsvReport();
  if (req.query.download === 'true') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${report.fileName}"`);
    await pipeline(fs.createReadStream(report.filePath), res);
    return;
  }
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

async function streamOverdueLoansInline(req, res) {
  const fileName = `overdue-loans-${new Date().toISOString().slice(0, 10)}.csv`;
  const transform = createOverdueCsvTransform();
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  await pipeline(createOverdueQueryReadable(), transform, res);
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
