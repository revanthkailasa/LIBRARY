'use strict';

const mongoose = require('mongoose');

const copySchema = new mongoose.Schema(
  {
    libraryId: { type: Number, unique: true, sparse: true },
    bookId: { type: Number, required: true, index: true },
    book: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CatalogBook',
      required: true,
      index: true,
    },
    barcode: { type: String, required: true, unique: true, trim: true, uppercase: true },
    condition: {
      type: String,
      enum: ['new', 'good', 'fair', 'damaged'],
      default: 'good',
    },
    status: {
      type: String,
      enum: ['available', 'loaned', 'reserved', 'maintenance', 'lost'],
      default: 'available',
      index: true,
    },
    shelfLocation: { type: String, required: true, trim: true, maxlength: 40 },
  },
  { timestamps: true },
);

module.exports = mongoose.models.CatalogCopy || mongoose.model('CatalogCopy', copySchema);
