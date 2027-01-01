'use strict';

/**
 * Owner: Ganugula Ayyappa
 */
const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { authorize } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { csvUpload } = require('../middleware/upload');
const {
  createBookSchema,
  updateBookSchema,
  listBooksQuerySchema,
} = require('../validators/book.validator');
const bookController = require('../controllers/book.controller');

const router = express.Router();

// All book catalog endpoints require a valid JWT and role check (CO5 requirement).
router.use(authenticate);

// CO5 MongoDB query API: search (title/author), genre, availability, sort by year/popularity, paginated
router.get(
  '/',
  authorize('admin', 'librarian', 'member', 'visitor'),
  validate(listBooksQuerySchema, 'query'),
  asyncHandler(bookController.queryBooks),
);

// SQLite catalogue fallback for UI when MongoDB is not running locally
router.get(
  '/sqlite',
  authorize('admin', 'librarian', 'member', 'visitor'),
  validate(listBooksQuerySchema, 'query'),
  asyncHandler(bookController.listBooksSqlite),
);

// Bulk CSV import via Transform stream + pipeline (must sit before /:id route)
router.post(
  '/import',
  authorize('admin', 'librarian'),
  csvUpload.single('file'),
  asyncHandler(bookController.importBooksCsv),
);

router.get(
  '/import/rejects',
  authorize('admin', 'librarian'),
  asyncHandler(bookController.downloadRejectsCsv),
);

router.get(
  '/:id/activity',
  authorize('admin', 'librarian'),
  asyncHandler(bookController.getBookActivity),
);

router.get(
  '/:id',
  authorize('admin', 'librarian', 'member', 'visitor'),
  asyncHandler(bookController.getBookById),
);

router.post(
  '/',
  authorize('admin', 'librarian', 'member'),
  validate(createBookSchema),
  asyncHandler(bookController.createBook),
);

router.patch(
  '/:id',
  authorize('admin', 'librarian'),
  validate(updateBookSchema),
  asyncHandler(bookController.updateBook),
);

router.delete(
  '/:id',
  authorize('admin'),
  asyncHandler(bookController.deleteBook),
);

module.exports = router;
