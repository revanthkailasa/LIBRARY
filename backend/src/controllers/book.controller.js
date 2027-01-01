'use strict';

/**
 * Owner: Ganugula Ayyappa
 * Books controller:
 *   - GET /books executes the MongoDB/Mongoose query API (case-insensitive search on title/author,
 *     genre filter, availability filter, year range, sort by year or popularity, pagination).
 *   - GET /books/:id/activity demonstrates Mongoose .populate() on referenced Loan & Reservation docs.
 *   - POST/PATCH/DELETE write to SQLite (with copies) and sync to MongoDB.
 *   - POST /books/import streams CSV through Transform + pipeline and writes rejects.csv.
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const mongoose = require('mongoose');
const { env } = require('../config/env');
const { getDb, syncBookCopyCounts, withTransaction } = require('../db/sqlite');
const { isMongoConnected } = require('../db/mongo');
const CatalogBook = require('../models/Book');
const CatalogLoan = require('../models/Loan');
const CatalogReservation = require('../models/Reservation');
const { importBooksFromCsv } = require('../streams/bookImportStream');
const { escapeRegex } = require('../utils/isbn');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

const SORT_FIELD_MAP = {
  year: 'publicationYear',
  popularity: 'popularityScore',
  title: 'title',
  createdAt: 'createdAt',
};

function requireMongo() {
  if (!isMongoConnected()) {
    throw new AppError(
      'MongoDB is not connected. Start MongoDB or configure MONGODB_URI in .env to query the catalog API.',
      503,
      'MONGODB_UNAVAILABLE',
    );
  }
}

/**
 * CO5 MongoDB Query API: GET /books
 * Supports filters (genre, availability, yearFrom, yearTo), case-insensitive search
 * (title or author), sorting (year or popularity), and pagination together.
 */
async function queryBooks(req, res) {
  requireMongo();

  const { search, genre, availability, yearFrom, yearTo, sortBy, order, page, limit } = req.query;
  const filter = {};

  if (search) {
    const safePattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ title: safePattern }, { author: safePattern }];
  }

  if (genre) {
    const genres = genre
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean)
      .map((g) => new RegExp(`^${escapeRegex(g)}$`, 'i'));
    if (genres.length === 1) {
      filter.genre = genres[0];
    } else if (genres.length > 1) {
      filter.genre = { $in: genres };
    }
  }

  if (availability === 'available') {
    filter.availableCopies = { $gt: 0 };
  } else if (availability === 'unavailable') {
    filter.availableCopies = 0;
  }

  if (yearFrom !== undefined || yearTo !== undefined) {
    filter.publicationYear = {};
    if (yearFrom !== undefined) filter.publicationYear.$gte = yearFrom;
    if (yearTo !== undefined) filter.publicationYear.$lte = yearTo;
  }

  const sortKey = SORT_FIELD_MAP[sortBy] || 'popularityScore';
  const sortDirection = order === 'asc' ? 1 : -1;
  const sortObj = { [sortKey]: sortDirection, title: 1 };

  const skip = (page - 1) * limit;

  const [books, totalItems] = await Promise.all([
    CatalogBook.find(filter).sort(sortObj).skip(skip).limit(limit).lean({ virtuals: true }),
    CatalogBook.countDocuments(filter),
  ]);

  const totalPages = Math.ceil(totalItems / limit) || 1;

  return sendSuccess(res, {
    message: 'Books retrieved from MongoDB catalog.',
    data: books,
    meta: {
      page,
      limit,
      totalItems,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
      filters: { search: search || null, genre: genre || null, availability, yearFrom: yearFrom || null, yearTo: yearTo || null },
      sort: { sortBy, order },
      source: 'mongodb',
    },
  });
}

/**
 * Lightweight SQLite catalog browse endpoint (used by the web UI when MongoDB is offline).
 * Keeps GET /books strictly backed by MongoDB/Mongoose as required by CO5.
 */
async function listBooksSqlite(req, res) {
  const { search, genre, availability, yearFrom, yearTo, sortBy, order, page, limit } = req.query;
  const db = getDb();

  const clauses = [];
  const params = [];

  if (search) {
    clauses.push('(lower(title) LIKE ? OR lower(author) LIKE ? OR lower(isbn) LIKE ?)');
    const like = `%${search.toLowerCase()}%`;
    params.push(like, like, like);
  }
  if (genre) {
    clauses.push('lower(genre) = lower(?)');
    params.push(genre.trim());
  }
  if (availability === 'available') {
    clauses.push('available_copies > 0');
  } else if (availability === 'unavailable') {
    clauses.push('available_copies = 0');
  }
  if (yearFrom !== undefined) {
    clauses.push('publication_year >= ?');
    params.push(yearFrom);
  }
  if (yearTo !== undefined) {
    clauses.push('publication_year <= ?');
    params.push(yearTo);
  }

  const sortMap = {
    year: 'publication_year',
    popularity: 'times_borrowed',
    title: 'title',
    createdAt: 'created_at',
  };
  const sortCol = sortMap[sortBy] || 'times_borrowed';
  const dir = order === 'asc' ? 'ASC' : 'DESC';
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const totalItems = db.prepare(`SELECT COUNT(*) AS count FROM books ${whereSql}`).get(...params).count;
  const rows = db
    .prepare(`SELECT * FROM books ${whereSql} ORDER BY ${sortCol} ${dir}, title ASC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  const totalPages = Math.ceil(totalItems / limit) || 1;

  return sendSuccess(res, {
    message: 'Books retrieved from SQLite catalogue.',
    data: rows,
    meta: {
      page,
      limit,
      totalItems,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
      source: 'sqlite',
    },
  });
}

async function getBookById(req, res) {
  const { id } = req.params;
  const db = getDb();

  let sqliteBook = null;
  let mongoBook = null;

  if (/^\d+$/.test(id)) {
    sqliteBook = db.prepare('SELECT * FROM books WHERE id = ?').get(Number(id));
    if (sqliteBook && isMongoConnected()) {
      mongoBook = await CatalogBook.findOne({ isbn: sqliteBook.isbn }).lean({ virtuals: true });
    }
  } else if (mongoose.Types.ObjectId.isValid(id)) {
    requireMongo();
    mongoBook = await CatalogBook.findById(id).lean({ virtuals: true });
    if (mongoBook) {
      sqliteBook = db.prepare('SELECT * FROM books WHERE isbn = ?').get(mongoBook.isbn);
    }
  } else {
    throw new AppError('Book id must be a positive integer or valid MongoDB ObjectId.', 400, 'INVALID_ID');
  }

  if (!sqliteBook && !mongoBook) {
    throw new AppError('Book not found.', 404, 'BOOK_NOT_FOUND');
  }

  const copies = sqliteBook
    ? db
        .prepare('SELECT id, barcode, condition, status, shelf_location FROM copies WHERE book_id = ? ORDER BY id ASC')
        .all(sqliteBook.id)
    : [];

  return sendSuccess(res, {
    message: 'Book details retrieved successfully.',
    data: {
      ...(sqliteBook || {}),
      mongoId: mongoBook ? mongoBook._id : null,
      editionInfo: mongoBook ? mongoBook.editionInfo : undefined,
      ratingsSummary: mongoBook ? mongoBook.ratingsSummary : undefined,
      tags: mongoBook ? mongoBook.tags : undefined,
      copies,
    },
  });
}

/**
 * Demonstrates Mongoose .populate() across referenced CatalogLoan & CatalogReservation collections.
 */
async function getBookActivity(req, res) {
  requireMongo();
  const { id } = req.params;

  let book = null;
  if (mongoose.Types.ObjectId.isValid(id)) {
    book = await CatalogBook.findById(id);
  } else if (/^\d+$/.test(id)) {
    book = await CatalogBook.findOne({ sqliteBookId: Number(id) });
  } else {
    throw new AppError('Invalid book identifier.', 400, 'INVALID_ID');
  }

  if (!book) {
    throw new AppError('Book not found in MongoDB catalog.', 404, 'BOOK_NOT_FOUND');
  }

  const [recentLoans, pendingReservations] = await Promise.all([
    CatalogLoan.find({ book: book._id })
      .populate('book', 'title isbn author')
      .populate('member', 'name email membershipNumber role')
      .sort({ issuedAt: -1 })
      .limit(20)
      .lean(),
    CatalogReservation.find({ book: book._id })
      .populate('book', 'title isbn')
      .populate('member', 'name email membershipNumber')
      .sort({ reservedAt: -1 })
      .limit(20)
      .lean(),
  ]);

  return sendSuccess(res, {
    message: 'Book circulation activity retrieved with populated MongoDB references.',
    data: {
      book: {
        id: book._id,
        isbn: book.isbn,
        title: book.title,
        author: book.author,
        availableCopies: book.availableCopies,
        totalCopies: book.totalCopies,
      },
      recentLoans,
      pendingReservations,
    },
  });
}

async function createBook(req, res) {
  requireMongo();
  const {
    isbn,
    title,
    author,
    genre,
    publication_year,
    publisher,
    description,
    pages,
    language,
    format,
    tags,
    initial_copies,
    shelf_location,
  } = req.body;

  const created = withTransaction((db) => {
    const existing = db.prepare('SELECT id FROM books WHERE isbn = ?').get(isbn);
    if (existing) {
      throw new AppError(`Book with ISBN '${isbn}' already exists.`, 409, 'ISBN_EXISTS');
    }

    const info = db
      .prepare(`
        INSERT INTO books (isbn, title, author, genre, publication_year, publisher, description)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(isbn, title, author, genre, publication_year, publisher || null, description || null);

    const bookId = Number(info.lastInsertRowid);
    const insertCopy = db.prepare(`
      INSERT INTO copies (book_id, barcode, condition, status, shelf_location)
      VALUES (?, ?, 'new', 'available', ?)
    `);

    for (let i = 1; i <= initial_copies; i += 1) {
      const barcode = `LIB-${isbn.slice(-6)}-${String(bookId).padStart(3, '0')}-${String(i).padStart(2, '0')}`;
      insertCopy.run(bookId, barcode, shelf_location);
    }

    syncBookCopyCounts(bookId);
    return db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
  });

  try {
    await CatalogBook.findOneAndUpdate(
      { isbn: created.isbn },
      {
        $set: {
          sqliteBookId: created.id,
          isbn: created.isbn,
          title: created.title,
          author: created.author,
          genre: created.genre,
          publicationYear: created.publication_year,
          description: created.description || '',
          totalCopies: created.total_copies,
          availableCopies: created.available_copies,
          popularityScore: created.times_borrowed,
          tags: tags || [genre.toLowerCase()],
          editionInfo: {
            publisher: publisher || 'Unknown Publisher',
            pages,
            language: language || 'English',
            format: format || 'paperback',
          },
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
  } catch (err) {
    withTransaction((db) => {
      db.prepare('DELETE FROM copies WHERE book_id = ?').run(created.id);
      db.prepare('DELETE FROM books WHERE id = ?').run(created.id);
    });
    throw err;
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Book created successfully.',
    data: created,
  });
}

async function updateBook(req, res) {
  const { id } = req.params;
  if (!/^\d+$/.test(id)) {
    throw new AppError('Book id must be a positive integer.', 400, 'INVALID_ID');
  }
  const bookId = Number(id);
  const db = getDb();

  const existing = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
  if (!existing) {
    throw new AppError('Book not found.', 404, 'BOOK_NOT_FOUND');
  }

  const fields = [];
  const params = [];
  const updatable = ['title', 'author', 'genre', 'publication_year', 'publisher', 'description'];

  for (const col of updatable) {
    if (req.body[col] !== undefined) {
      fields.push(`${col} = ?`);
      params.push(req.body[col]);
    }
  }

  if (fields.length > 0) {
    fields.push("updated_at = datetime('now')");
    params.push(bookId);
    db.prepare(`UPDATE books SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  }

  const updated = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);

  if (isMongoConnected()) {
    const mongoSet = {
      title: updated.title,
      author: updated.author,
      genre: updated.genre,
      publicationYear: updated.publication_year,
      description: updated.description || '',
      'editionInfo.publisher': updated.publisher || 'Unknown Publisher',
    };
    if (req.body.tags) {
      mongoSet.tags = req.body.tags;
    }
    await CatalogBook.findOneAndUpdate({ isbn: updated.isbn }, { $set: mongoSet });
  }

  return sendSuccess(res, {
    message: 'Book updated successfully.',
    data: updated,
  });
}

async function deleteBook(req, res) {
  const { id } = req.params;
  if (!/^\d+$/.test(id)) {
    throw new AppError('Book id must be a positive integer.', 400, 'INVALID_ID');
  }
  const bookId = Number(id);
  const db = getDb();

  const existing = db.prepare('SELECT id, isbn FROM books WHERE id = ?').get(bookId);
  if (!existing) {
    throw new AppError('Book not found.', 404, 'BOOK_NOT_FOUND');
  }

  const activeLoan = db
    .prepare('SELECT id FROM loans WHERE book_id = ? AND returned_at IS NULL LIMIT 1')
    .get(bookId);
  if (activeLoan) {
    throw new AppError('Cannot delete book while copies are currently loaned out.', 409, 'BOOK_ON_LOAN');
  }

  db.prepare('DELETE FROM books WHERE id = ?').run(bookId);

  if (isMongoConnected()) {
    await CatalogBook.deleteOne({ isbn: existing.isbn });
  }

  return sendSuccess(res, {
    message: 'Book deleted successfully.',
    data: { id: bookId, isbn: existing.isbn },
  });
}

/**
 * Bulk CSV import via Transform stream + pipeline (writes bad rows to exports/rejects.csv).
 */
async function importBooksCsv(req, res) {
  if (!req.file) {
    throw new AppError('Please upload a CSV file under form-data field name "file".', 400, 'FILE_REQUIRED');
  }

  try {
    const summary = await importBooksFromCsv(req.file.path);
    return sendSuccess(res, {
      statusCode: 201,
      message: `CSV import completed: ${summary.importedCount} imported, ${summary.rejectedCount} rejected.`,
      data: {
        totalRows: summary.totalRows,
        importedCount: summary.importedCount,
        rejectedCount: summary.rejectedCount,
        rejectsFile: summary.rejectsFile,
        downloadRejectsUrl: '/books/import/rejects',
      },
    });
  } finally {
    await fsp.unlink(req.file.path).catch(() => {});
  }
}

async function downloadRejectsCsv(req, res) {
  const rejectsPath = path.join(env.exportDir, 'rejects.csv');
  try {
    await fsp.access(rejectsPath, fs.constants.R_OK);
  } catch {
    throw new AppError('No rejects.csv report found yet. Run POST /books/import first.', 404, 'FILE_NOT_FOUND');
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="rejects.csv"');

  const stream = fs.createReadStream(rejectsPath);
  stream.on('error', (err) => {
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: 'Failed to stream rejects.csv', error: { code: 'STREAM_ERROR', details: err.message } });
    } else {
      res.destroy(err);
    }
  });
  stream.pipe(res);
}

module.exports = {
  queryBooks,
  listBooksSqlite,
  getBookById,
  getBookActivity,
  createBook,
  updateBook,
  deleteBook,
  importBooksCsv,
  downloadRejectsCsv,
};
