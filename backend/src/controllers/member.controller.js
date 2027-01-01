'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { env } = require('../config/env');
const CatalogFine = require('../models/Fine');
const CatalogLoan = require('../models/Loan');
const CatalogMember = require('../models/Member');
const CatalogReservation = require('../models/Reservation');
const { nextLibraryId, withMongoTransaction, isDuplicateKey } = require('../db/mongoData');
const { escapeRegex } = require('../utils/isbn');
const {
  fineToApi,
  loanToApi,
  memberToApi,
  paginate,
  reservationToApi,
} = require('../utils/mongoSerialize');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

async function listMembers(req, res) {
  const { role, status, search, page, limit } = req.query;
  const filter = {};
  if (role) filter.role = role;
  if (status) filter.status = status;
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: pattern }, { email: pattern }, { membershipNumber: pattern }];
  }

  const [documents, totalItems] = await Promise.all([
    CatalogMember.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    CatalogMember.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Members retrieved successfully.',
    data: documents.map(memberToApi),
    meta: paginate(page, limit, totalItems),
  });
}

async function getMemberById(req, res) {
  const member = await CatalogMember.findOne({ libraryId: Number(req.params.id) });
  if (!member) {
    throw new AppError('Member not found.', 404, 'MEMBER_NOT_FOUND');
  }

  return sendSuccess(res, {
    message: 'Member retrieved successfully.',
    data: memberToApi(member),
  });
}

async function getMemberSummary(req, res) {
  const memberId = Number(req.params.id);
  const member = await CatalogMember.findOne({ libraryId: memberId });
  if (!member) {
    throw new AppError('Member not found.', 404, 'MEMBER_NOT_FOUND');
  }

  const [loanDocs, reservationDocs, fineDocs] = await Promise.all([
    CatalogLoan.find({ memberId }).populate('book copy').sort({ issuedAt: -1 }),
    CatalogReservation.find({ memberId }).populate('book member').sort({ reservedAt: -1 }),
    CatalogFine.find({ memberId })
      .populate({ path: 'loan', populate: { path: 'book' } })
      .populate('member')
      .sort({ createdAt: -1 }),
  ]);

  const loans = loanDocs.map((loan) => loanToApi(loan, {
    book: loan.book,
    copy: loan.copy,
  }));
  const reservations = reservationDocs.map((reservation) => reservationToApi(reservation, {
    book: reservation.book,
    member: reservation.member,
  }));
  const fines = fineDocs.map((fine) => fineToApi(fine, {
    loan: fine.loan,
    book: fine.loan?.book,
    member: fine.member,
  }));
  const unpaidFineTotal = fineDocs
    .filter((fine) => fine.status === 'unpaid')
    .reduce((sum, fine) => sum + fine.amount, 0);

  return sendSuccess(res, {
    message: 'Member circulation summary retrieved.',
    data: {
      member: memberToApi(member),
      stats: {
        activeLoans: loanDocs.filter((loan) => !loan.returnedAt).length,
        totalLoans: loanDocs.length,
        pendingReservations: reservationDocs.filter((reservation) => reservation.status === 'pending').length,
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
  const membershipNumber = membership_number
    || `${role.slice(0, 3).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const passwordHash = await bcrypt.hash(password, env.bcryptSaltRounds);

  try {
    const member = await withMongoTransaction(async (session) => {
      const libraryId = await nextLibraryId('members', session);
      const [created] = await CatalogMember.create(
        [{ libraryId, name, email, passwordHash, role, membershipNumber, phone: phone || null, status: 'active' }],
        { session },
      );
      return created;
    });

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Member created successfully.',
      data: memberToApi(member),
    });
  } catch (err) {
    if (isDuplicateKey(err)) {
      throw new AppError('A member with this email or membership number already exists.', 409, 'EMAIL_EXISTS');
    }
    throw err;
  }
}

async function updateMember(req, res) {
  const memberId = Number(req.params.id);
  if ((req.body.role !== undefined || req.body.status !== undefined) && req.user.role !== 'admin') {
    throw new AppError('Only administrators may modify member roles or account status.', 403, 'FORBIDDEN');
  }

  const update = {};
  for (const field of ['name', 'phone', 'role', 'status']) {
    if (req.body[field] !== undefined) update[field] = req.body[field];
  }

  const member = await CatalogMember.findOneAndUpdate(
    { libraryId: memberId },
    { $set: update },
    { new: true, runValidators: true },
  );
  if (!member) {
    throw new AppError('Member not found.', 404, 'MEMBER_NOT_FOUND');
  }

  return sendSuccess(res, {
    message: 'Member updated successfully.',
    data: memberToApi(member),
  });
}

async function deleteMember(req, res) {
  const memberId = Number(req.params.id);
  if (memberId === req.user.id) {
    throw new AppError('Administrators cannot delete their own active account.', 400, 'CANNOT_DELETE_SELF');
  }

  await withMongoTransaction(async (session) => {
    const member = await CatalogMember.findOne({ libraryId: memberId }).session(session);
    if (!member) {
      throw new AppError('Member not found.', 404, 'MEMBER_NOT_FOUND');
    }

    const activeLoan = await CatalogLoan.exists({ memberId, returnedAt: null }).session(session);
    if (activeLoan) {
      throw new AppError('Cannot delete member with active unreturned loans.', 409, 'MEMBER_HAS_ACTIVE_LOANS');
    }
    const historicalLoan = await CatalogLoan.exists({ memberId }).session(session);
    const fine = await CatalogFine.exists({ memberId }).session(session);
    if (historicalLoan || fine) {
      throw new AppError('Cannot delete a member with circulation history.', 409, 'MEMBER_HAS_RECORDS');
    }

    await CatalogReservation.deleteMany({ memberId }, { session });
    await member.deleteOne({ session });
  });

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
