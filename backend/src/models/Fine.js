'use strict';

/**
 * Owner: Kailasa Revanth
 * MongoDB Fine schema (Phase 2).
 * References CatalogLoan and CatalogMember to preserve single source of truth.
 */
const mongoose = require('mongoose');

const fineSchema = new mongoose.Schema(
  {
    libraryId: { type: Number, unique: true, sparse: true },
    loanId: { type: Number, required: true, index: true },
    loan: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CatalogLoan',
      required: [true, 'Loan reference is required'],
      index: true,
    },
    memberId: { type: Number, required: true, index: true },
    member: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CatalogMember',
      required: [true, 'Member reference is required'],
      index: true,
    },
    amount: {
      type: Number,
      required: [true, 'Fine amount is required'],
      min: [0, 'Fine amount cannot be negative'],
    },
    reason: {
      type: String,
      required: [true, 'Reason is required'],
      trim: true,
      maxlength: 250,
    },
    status: {
      type: String,
      enum: ['unpaid', 'paid', 'waived'],
      default: 'unpaid',
      index: true,
    },
    paidAt: { type: Date, default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.models.CatalogFine || mongoose.model('CatalogFine', fineSchema);
