'use strict';

const { env } = require('../config/env');
const CatalogBook = require('../models/Book');
const CatalogMember = require('../models/Member');
const CatalogReservation = require('../models/Reservation');
const { nextLibraryId, withMongoTransaction, isDuplicateKey } = require('../db/mongoData');
const { paginate, reservationToApi } = require('../utils/mongoSerialize');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

async function listReservations(req, res) {
  const { status, book_id, member_id, page, limit } = req.query;
  const filter = {};
  if (req.user.role === 'member') {
    filter.memberId = req.user.id;
  } else if (member_id) {
    filter.memberId = member_id;
  }
  if (status) filter.status = status;
  if (book_id) filter.bookId = book_id;

  const [documents, totalItems] = await Promise.all([
    CatalogReservation.find(filter)
      .populate('book member')
      .sort({ reservedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    CatalogReservation.countDocuments(filter),
  ]);
  return sendSuccess(res, {
    message: 'Reservations retrieved successfully.',
    data: documents.map((reservation) =>
      reservationToApi(reservation, { book: reservation.book, member: reservation.member })),
    meta: paginate(page, limit, totalItems),
  });
}

async function getReservationById(req, res) {
  const reservation = await CatalogReservation.findOne({ libraryId: Number(req.params.id) })
    .populate('book member');
  if (!reservation) {
    throw new AppError('Reservation not found.', 404, 'RESERVATION_NOT_FOUND');
  }
  if (req.user.role === 'member' && reservation.memberId !== req.user.id) {
    throw new AppError('You can only view your own reservations.', 403, 'FORBIDDEN');
  }
  return sendSuccess(res, {
    message: 'Reservation retrieved successfully.',
    data: reservationToApi(reservation, { book: reservation.book, member: reservation.member }),
  });
}

async function createReservation(req, res) {
  const { book_id, notes } = req.body;
  const memberId = req.user.role === 'member' ? req.user.id : req.body.member_id || req.user.id;
  const expiresAt = new Date(Date.now() + env.reservationHoldDays * 86400000);

  try {
    const reservation = await withMongoTransaction(async (session) => {
      const book = await CatalogBook.findOne({ libraryId: book_id }).session(session);
      if (!book) {
        throw new AppError('Referenced book not found.', 404, 'BOOK_NOT_FOUND');
      }
      const member = await CatalogMember.findOne({ libraryId: memberId }).session(session);
      if (!member) {
        throw new AppError('Referenced member not found.', 404, 'MEMBER_NOT_FOUND');
      }
      if (member.status !== 'active') {
        throw new AppError(`Cannot create reservation for ${member.status} member.`, 409, 'MEMBER_NOT_ACTIVE');
      }
      const libraryId = await nextLibraryId('reservations', session);
      const [created] = await CatalogReservation.create(
        [{
          libraryId,
          bookId: book.libraryId,
          book: book._id,
          memberId: member.libraryId,
          member: member._id,
          expiresAt,
          status: 'pending',
          notes: notes || '',
        }],
        { session },
      );
      return created;
    });

    await reservation.populate('book member');
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Reservation placed successfully.',
      data: reservationToApi(reservation, { book: reservation.book, member: reservation.member }),
    });
  } catch (err) {
    if (isDuplicateKey(err)) {
      throw new AppError('An active reservation for this book already exists for this member.', 409, 'DUPLICATE_RESERVATION');
    }
    throw err;
  }
}

async function updateReservation(req, res) {
  const reservationId = Number(req.params.id);
  const reservation = await CatalogReservation.findOne({ libraryId: reservationId });
  if (!reservation) {
    throw new AppError('Reservation not found.', 404, 'RESERVATION_NOT_FOUND');
  }
  if (req.user.role === 'member') {
    if (reservation.memberId !== req.user.id) {
      throw new AppError('You can only modify your own reservations.', 403, 'FORBIDDEN');
    }
    if (req.body.status !== 'cancelled') {
      throw new AppError('Members may only cancel their own reservations.', 403, 'FORBIDDEN');
    }
  }

  reservation.status = req.body.status;
  if (req.body.notes !== undefined) reservation.notes = req.body.notes;
  await reservation.save();
  return sendSuccess(res, {
    message: 'Reservation updated successfully.',
    data: reservationToApi(reservation),
  });
}

async function deleteReservation(req, res) {
  const reservationId = Number(req.params.id);
  const reservation = await CatalogReservation.findOne({ libraryId: reservationId });
  if (!reservation) {
    throw new AppError('Reservation not found.', 404, 'RESERVATION_NOT_FOUND');
  }
  if (req.user.role === 'member' && reservation.memberId !== req.user.id) {
    throw new AppError('You can only delete your own reservations.', 403, 'FORBIDDEN');
  }

  await reservation.deleteOne();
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
