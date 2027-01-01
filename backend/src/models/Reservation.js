'use strict';

/**
 * Owner: Kailasa Revanth
 * MongoDB Reservation schema (Phase 2).
 * References CatalogBook and CatalogMember to prevent data duplication.
 */
const mongoose = require('mongoose');

const reservationSchema = new mongoose.Schema(
  {
    libraryId: { type: Number, unique: true, sparse: true },
    bookId: { type: Number, required: true, index: true },
    book: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CatalogBook',
      required: [true, 'Book reference is required'],
      index: true,
    },
    memberId: { type: Number, required: true, index: true },
    member: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CatalogMember',
      required: [true, 'Member reference is required'],
      index: true,
    },
    reservedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ['pending', 'fulfilled', 'cancelled', 'expired'],
      default: 'pending',
      index: true,
    },
    notes: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { timestamps: true },
);

reservationSchema.index(
  { bookId: 1, memberId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: 'pending',
      bookId: { $type: 'number' },
      memberId: { $type: 'number' },
    },
  },
);

module.exports =
  mongoose.models.CatalogReservation || mongoose.model('CatalogReservation', reservationSchema);
