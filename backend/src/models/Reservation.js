'use strict';

/**
 * Owner: Kailasa Revanth
 * MongoDB Reservation schema (Phase 2).
 * References CatalogBook and CatalogMember to prevent data duplication.
 */
const mongoose = require('mongoose');

const reservationSchema = new mongoose.Schema(
  {
    sqliteReservationId: { type: Number, unique: true, sparse: true },
    book: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CatalogBook',
      required: [true, 'Book reference is required'],
      index: true,
    },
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

module.exports =
  mongoose.models.CatalogReservation || mongoose.model('CatalogReservation', reservationSchema);
