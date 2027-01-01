'use strict';

/**
 * Owner: Gurrampally Ganesh
 * MongoDB Member profile schema (Phase 2).
 * Sensitive password hashes remain in SQLite auth store and are never stored in CatalogMember.
 */
const mongoose = require('mongoose');

const notificationPrefsSchema = new mongoose.Schema(
  {
    emailDueReminders: { type: Boolean, default: true },
    emailReservationReady: { type: Boolean, default: true },
  },
  { _id: false },
);

const memberSchema = new mongoose.Schema(
  {
    sqliteMemberId: { type: Number, unique: true, sparse: true },
    name: {
      type: String,
      required: [true, 'Member name is required'],
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      trim: true,
      lowercase: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address'],
    },
    membershipNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    role: {
      type: String,
      enum: ['admin', 'librarian', 'member', 'visitor'],
      default: 'member',
    },
    department: { type: String, trim: true, maxlength: 80, default: 'General' },
    status: {
      type: String,
      enum: ['active', 'suspended', 'inactive'],
      default: 'active',
    },
    notificationPrefs: {
      type: notificationPrefsSchema,
      default: () => ({}),
    },
  },
  { timestamps: true },
);

module.exports = mongoose.models.CatalogMember || mongoose.model('CatalogMember', memberSchema);
