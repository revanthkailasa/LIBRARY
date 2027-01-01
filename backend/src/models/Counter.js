'use strict';

const mongoose = require('mongoose');

const counterSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    sequence: { type: Number, required: true, default: 0 },
  },
  { versionKey: false },
);

module.exports = mongoose.models.LibraryCounter || mongoose.model('LibraryCounter', counterSchema);
