'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const mongoose = require('mongoose');
const { env } = require('../config/env');
const CatalogBook = require('../models/Book');
const CatalogCopy = require('../models/Copy');
const CatalogLoan = require('../models/Loan');
const CatalogReservation = require('../models/Reservation');
const { nextLibraryId, withMongoTransaction, isDuplicateKey } = require('../db/mongoData');
const { bookToApi, copyToApi, loanToApi, reservationToApi, paginate } = require('../utils/mongoSerialize');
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

async function findBook(id, session = null) {
  let query;
  if (/^\d+$/.test(id)) {
    query = CatalogBook.findOne({ libraryId: Number(id) });
  } else if (mongoose.Types.ObjectId.isValid(id)) {
    query = CatalogBook.findById(id);
  } else {
    throw new AppError('Book id must be a positive integer or valid MongoDB ObjectId.', 400, 'INVALID_ID');
  }
  if (session) query.session(session);
  return query;
}

async function queryBooks(req, res) {
  const { search, genre, availability, yearFrom, yearTo, sortBy, order, page, limit } = req.query;
  const filter = {};

  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ title: pattern }, { author: pattern }, { isbn: pattern }];
  }
  if (genre) {
    const genres = genre.split(',').map((item) => item.trim()).filter(Boolean);
    if (genres.length) {
      filter.genre = { $in: genres.map((item) => new RegExp(`^${escapeRegex(item)}$`, 'i')) };
    }
  }
  if (availability === 'available') filter.availableCopies = { $gt: 0 };
  if (availability === 'unavailable') filter.availableCopies = 0;
  if (yearFrom !== undefined || yearTo !== undefined) {
    filter.publicationYear = {};
    if (yearFrom !== undefined) filter.publicationYear.$gte = yearFrom;
    if (yearTo !== undefined) filter.publicationYear.$lte = yearTo;
  }

  const sortKey = SORT_FIELD_MAP[sortBy] || 'popularityScore';
  const direction = order === 'asc' ? 1 : -1;
  const [books, totalItems] = await Promise.all([
    CatalogBook.find(filter)
      .sort({ [sortKey]: direction, title: 1 })
      .skip((page - 1) * limit)
      .limit(limit),
    CatalogBook.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Books retrieved from MongoDB catalog.',
    data: books.map(bookToApi),
    meta: {
      ...paginate(page, limit, totalItems),
      hasNextPage: page < (Math.ceil(totalItems / limit) || 1),
      hasPrevPage: page > 1,
      filters: { search: search || null, genre: genre || null, availability, yearFrom: yearFrom || null, yearTo: yearTo || null },
      sort: { sortBy, order },
      source: 'mongodb',
    },
  });
}

async function getBookById(req, res) {
  const book = await findBook(req.params.id, session);
  if (!book) {
    throw new AppError('Book not found.', 404, 'BOOK_NOT_FOUND');
  }

  const copies = await CatalogCopy.find({ bookId: book.libraryId }).sort({ libraryId: 1 });
  return sendSuccess(res, {
    message: 'Book details retrieved successfully.',
    data: {
      ...bookToApi(book),
      copies: copies.map((copy) => copyToApi(copy)),
    },
  });
}

async function getBookActivity(req, res) {
  const book = await findBook(req.params.id);
  if (!book) {
    throw new AppError('Book not found in MongoDB catalog.', 404, 'BOOK_NOT_FOUND');
  }

  const [loans, reservations] = await Promise.all([
    CatalogLoan.find({ bookId: book.libraryId })
      .populate('book member copy')
      .sort({ issuedAt: -1 })
      .limit(20),
    CatalogReservation.find({ bookId: book.libraryId })
      .populate('book member')
      .sort({ reservedAt: -1 })
      .limit(20),
  ]);

  return sendSuccess(res, {
    message: 'Book circulation activity retrieved with populated MongoDB references.',
    data: {
      book: bookToApi(book),
      recentLoans: loans.map((loan) => loanToApi(loan, { book: loan.book, copy: loan.copy, member: loan.member })),
      pendingReservations: reservations.map((reservation) =>
        reservationToApi(reservation, { book: reservation.book, member: reservation.member })),
    },
  });
}

async function createBook(req, res) {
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

  try {
    const created = await withMongoTransaction(async (session) => {
      const libraryId = await nextLibraryId('books', session);
      const [book] = await CatalogBook.create(
        [{
          libraryId,
          isbn,
          title,
          author,
          genre,
          publicationYear: publication_year,
          publisher: publisher || 'Unknown Publisher',
          description: description || '',
          totalCopies: initial_copies,
          availableCopies: initial_copies,
          timesBorrowed: 0,
          popularityScore: 0,
          tags: tags || [genre.toLowerCase()],
          editionInfo: {
            publisher: publisher || 'Unknown Publisher',
            pages,
            language: language || 'English',
            format: format || 'paperback',
          },
        }],
        { session },
      );
      const copies = [];
      for (let index = 1; index <= initial_copies; index += 1) {
        copies.push({
          libraryId: await nextLibraryId('copies', session),
          bookId: libraryId,
          book: book._id,
          barcode: `LIB-${isbn.slice(-6)}-${String(libraryId).padStart(3, '0')}-${String(index).padStart(2, '0')}`,
          condition: 'new',
          status: 'available',
          shelfLocation: shelf_location,
        });
      }
      if (copies.length) await CatalogCopy.create(copies, { session, ordered: true });
      return book;
    });

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Book created successfully.',
      data: bookToApi(created),
    });
  } catch (err) {
    if (isDuplicateKey(err)) {
      throw new AppError(`Book with ISBN '${isbn}' already exists.`, 409, 'ISBN_EXISTS');
    }
    throw err;
  }
}

async function updateBook(req, res) {
  const book = await findBook(req.params.id);
  if (!book) {
    throw new AppError('Book not found.', 404, 'BOOK_NOT_FOUND');
  }

  const update = {};
  const fields = {
    title: 'title',
    author: 'author',
    genre: 'genre',
    publication_year: 'publicationYear',
    publisher: 'publisher',
    description: 'description',
    tags: 'tags',
  };
  for (const [source, target] of Object.entries(fields)) {
    if (req.body[source] !== undefined) update[target] = req.body[source];
  }
  if (req.body.publisher !== undefined) {
    update['editionInfo.publisher'] = req.body.publisher;
  }

  const updated = await CatalogBook.findOneAndUpdate(
    { _id: book._id },
    { $set: update },
    { new: true, runValidators: true },
  );
  return sendSuccess(res, {
    message: 'Book updated successfully.',
    data: bookToApi(updated),
  });
}

async function deleteBook(req, res) {
  const deletedBook = await withMongoTransaction(async (session) => {
    const book = await findBook(req.params.id);
    if (!book) {
      throw new AppError('Book not found.', 404, 'BOOK_NOT_FOUND');
    }
    if (await CatalogLoan.exists({ bookId: book.libraryId }).session(session)) {
      throw new AppError('Cannot delete a book with loan history.', 409, 'BOOK_HAS_HISTORY');
    }

    await CatalogCopy.deleteMany({ bookId: book.libraryId }, { session });
    await CatalogReservation.deleteMany({ bookId: book.libraryId }, { session });
    await book.deleteOne({ session });
    return book;
  });
  return sendSuccess(res, {
    message: 'Book deleted successfully.',
    data: { id: deletedBook.libraryId, isbn: deletedBook.isbn },
  });
}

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
  getBookById,
  getBookActivity,
  createBook,
  updateBook,
  deleteBook,
  importBooksCsv,
  downloadRejectsCsv,
};
