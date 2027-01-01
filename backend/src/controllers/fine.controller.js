'use strict';

const CatalogFine = require('../models/Fine');
const CatalogLoan = require('../models/Loan');
const { nextLibraryId, withMongoTransaction } = require('../db/mongoData');
const { fineToApi, paginate } = require('../utils/mongoSerialize');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

async function populateFine(fine) {
  await fine.populate([
    { path: 'loan', populate: { path: 'book' } },
    { path: 'member' },
  ]);
  return fineToApi(fine, {
    loan: fine.loan,
    book: fine.loan?.book,
    member: fine.member,
  });
}

async function listFines(req, res) {
  const { status, member_id, page, limit } = req.query;
  const filter = {};
  if (req.user.role === 'member') {
    filter.memberId = req.user.id;
  } else if (member_id) {
    filter.memberId = member_id;
  }
  if (status) filter.status = status;

  const [documents, totalItems, summary] = await Promise.all([
    CatalogFine.find(filter)
      .populate({ path: 'loan', populate: { path: 'book' } })
      .populate('member')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    CatalogFine.countDocuments(filter),
    CatalogFine.aggregate([
      { $match: { ...filter, status: 'unpaid' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
  ]);

  return sendSuccess(res, {
    message: 'Fines retrieved successfully.',
    data: documents.map((fine) => fineToApi(fine, {
      loan: fine.loan,
      book: fine.loan?.book,
      member: fine.member,
    })),
    meta: {
      ...paginate(page, limit, totalItems),
      unpaidAmountTotal: Number((summary[0]?.total || 0).toFixed(2)),
    },
  });
}

async function getFineById(req, res) {
  const fine = await CatalogFine.findOne({ libraryId: Number(req.params.id) });
  if (!fine) {
    throw new AppError('Fine not found.', 404, 'FINE_NOT_FOUND');
  }
  const result = await populateFine(fine);
  if (req.user.role === 'member' && fine.memberId !== req.user.id) {
    throw new AppError('You can only view your own fines.', 403, 'FORBIDDEN');
  }
  return sendSuccess(res, {
    message: 'Fine retrieved successfully.',
    data: result,
  });
}

async function createFine(req, res) {
  const { loan_id, amount, reason } = req.body;
  const fine = await withMongoTransaction(async (session) => {
    const loan = await CatalogLoan.findOne({ libraryId: loan_id }).session(session);
    if (!loan) {
      throw new AppError('Referenced loan not found.', 404, 'LOAN_NOT_FOUND');
    }
    const libraryId = await nextLibraryId('fines', session);
    const [created] = await CatalogFine.create(
      [{
        libraryId,
        loanId: loan.libraryId,
        loan: loan._id,
        memberId: loan.memberId,
        member: loan.member,
        amount,
        reason,
        status: 'unpaid',
      }],
      { session },
    );
    return created;
  });

  const result = await populateFine(fine);
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Fine created successfully.',
    data: result,
  });
}

async function updateFineStatus(req, res) {
  const fine = await CatalogFine.findOne({ libraryId: Number(req.params.id) });
  if (!fine) {
    throw new AppError('Fine not found.', 404, 'FINE_NOT_FOUND');
  }
  if (req.body.status === 'waived' && req.user.role !== 'admin') {
    throw new AppError('Only administrators are permitted to waive fines.', 403, 'FORBIDDEN');
  }
  if (fine.status === req.body.status) {
    throw new AppError(`Fine is already marked as '${req.body.status}'.`, 409, 'FINE_STATUS_UNCHANGED');
  }

  fine.status = req.body.status;
  if (fine.status === 'paid') fine.paidAt = new Date();
  if (req.body.reason !== undefined) fine.reason = req.body.reason;
  await fine.save();
  return sendSuccess(res, {
    message: `Fine marked as '${fine.status}'.`,
    data: await populateFine(fine),
  });
}

module.exports = { listFines, getFineById, createFine, updateFineStatus };
