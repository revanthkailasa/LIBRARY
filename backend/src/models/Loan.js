'use strict';

/**
 * Owner: Gampa Sai Pratheek
 * MongoDB Loan schema (Phase 2).
 * Embed vs Reference choice:
 *   - REFERENCES CatalogBook and CatalogMember via ObjectId (avoids duplicating mutable data;
 *     queried with Mongoose .populate()).
 *   - EMBEDS renewalHistory because renewals are small immutable events belonging only to this loan.
 */
const mongoose = require('mongoose');

const renewalEntrySchema = new mongoose.Schema(
  {
    previousDueDate: { type: Date, required: true },
    newDueDate: { type: Date, required: true },
    renewedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const loanSchema = new mongoose.Schema(
  {
    sqliteLoanId: { type: Number, unique: true, sparse: true },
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
    copyBarcode: {
      type: String,
      required: [true, 'Copy barcode is required'],
      trim: true,
      uppercase: true,
    },
    issuedAt: { type: Date, default: Date.now },
    dueDate: { type: Date, required: true, index: true },
    returnedAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ['active', 'returned', 'overdue'],
      default: 'active',
      index: true,
    },
    renewalHistory: {
      type: [renewalEntrySchema],
      default: [],
    },
  },
  { timestamps: true },
);

module.exports = mongoose.models.CatalogLoan || mongoose.model('CatalogLoan', loanSchema);
