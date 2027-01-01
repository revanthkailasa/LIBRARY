'use strict';

/**
 * Owner: Ganugula Ayyappa
 * MongoDB Book catalog schema (Phase 2).
 * Embed vs Reference choice:
 *   - EMBEDS editionInfo, ratingsSummary, and tags because they are small, bounded,
 *     and almost always read alongside the book itself.
 *   - DOES NOT embed loans or reservations (unbounded, independently queried);
 *     those collections reference CatalogBook by ObjectId instead.
 */
const mongoose = require('mongoose');
const { isValidIsbn, normalizeIsbn } = require('../utils/isbn');

const editionInfoSchema = new mongoose.Schema(
  {
    publisher: { type: String, trim: true, maxlength: 120, default: 'Unknown Publisher' },
    pages: { type: Number, min: 1, max: 20000 },
    language: { type: String, trim: true, default: 'English', maxlength: 40 },
    format: {
      type: String,
      enum: ['hardcover', 'paperback', 'ebook', 'reference'],
      default: 'paperback',
    },
  },
  { _id: false },
);

const ratingsSummarySchema = new mongoose.Schema(
  {
    average: { type: Number, min: 0, max: 5, default: 0 },
    count: { type: Number, min: 0, default: 0 },
  },
  { _id: false },
);

const bookSchema = new mongoose.Schema(
  {
    libraryId: { type: Number, unique: true, sparse: true },
    isbn: {
      type: String,
      required: [true, 'ISBN is required'],
      unique: true,
      trim: true,
      set: normalizeIsbn,
      validate: {
        validator: isValidIsbn,
        message: (props) => `'${props.value}' is not a valid ISBN-10 or ISBN-13 checksum`,
      },
    },
    title: {
      type: String,
      required: [true, 'Book title is required'],
      trim: true,
      minlength: [1, 'Title cannot be empty'],
      maxlength: [200, 'Title cannot exceed 200 characters'],
    },
    author: {
      type: String,
      required: [true, 'Author name is required'],
      trim: true,
      minlength: [2, 'Author name must be at least 2 characters'],
      maxlength: [150, 'Author name cannot exceed 150 characters'],
    },
    genre: {
      type: String,
      required: [true, 'Genre is required'],
      trim: true,
      maxlength: [80, 'Genre cannot exceed 80 characters'],
      index: true,
    },
    publicationYear: {
      type: Number,
      required: [true, 'Publication year is required'],
      min: [1450, 'Publication year must be >= 1450'],
      max: [2100, 'Publication year must be <= 2100'],
      index: true,
    },
    publisher: {
      type: String,
      trim: true,
      maxlength: [120, 'Publisher cannot exceed 120 characters'],
      default: 'Unknown Publisher',
    },
    description: {
      type: String,
      trim: true,
      maxlength: [2000, 'Description cannot exceed 2000 characters'],
      default: '',
    },
    totalCopies: {
      type: Number,
      required: true,
      min: [0, 'totalCopies cannot be negative'],
      default: 0,
    },
    availableCopies: {
      type: Number,
      required: true,
      min: [0, 'availableCopies cannot be negative'],
      default: 0,
      validate: {
        validator(value) {
          return value <= this.totalCopies;
        },
        message: 'availableCopies cannot exceed totalCopies',
      },
    },
    popularityScore: {
      type: Number,
      min: [0, 'popularityScore cannot be negative'],
      default: 0,
      index: true,
    },
    timesBorrowed: { type: Number, min: 0, default: 0 },
    tags: {
      type: [{ type: String, trim: true, lowercase: true, maxlength: 40 }],
      default: [],
    },
    editionInfo: {
      type: editionInfoSchema,
      default: () => ({}),
    },
    ratingsSummary: {
      type: ratingsSummarySchema,
      default: () => ({}),
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

bookSchema.virtual('isAvailable').get(function () {
  return this.availableCopies > 0;
});

bookSchema.index({ title: 1, author: 1 });
bookSchema.index({ genre: 1, publicationYear: -1 });
bookSchema.index({ availableCopies: 1, popularityScore: -1 });

module.exports = mongoose.models.CatalogBook || mongoose.model('CatalogBook', bookSchema);
