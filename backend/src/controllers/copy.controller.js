'use strict';

const CatalogBook = require('../models/Book');
const CatalogCopy = require('../models/Copy');
const CatalogLoan = require('../models/Loan');
const {
  nextLibraryId,
  syncBookCopyCounts,
  withMongoTransaction,
  isDuplicateKey,
} = require('../db/mongoData');
const { copyToApi, paginate } = require('../utils/mongoSerialize');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

async function listCopies(req, res) {
  const { book_id, status, page, limit } = req.query;
  const filter = {};
  if (book_id) filter.bookId = book_id;
  if (status) filter.status = status;

  const [copies, totalItems] = await Promise.all([
    CatalogCopy.find(filter)
      .populate('book')
      .sort({ libraryId: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    CatalogCopy.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Copies retrieved successfully.',
    data: copies.map((copy) => copyToApi(copy, copy.book)),
    meta: paginate(page, limit, totalItems),
  });
}

async function getCopyById(req, res) {
  const copy = await CatalogCopy.findOne({ libraryId: Number(req.params.id) }).populate('book');
  if (!copy) {
    throw new AppError('Copy not found.', 404, 'COPY_NOT_FOUND');
  }
  return sendSuccess(res, {
    message: 'Copy retrieved successfully.',
    data: copyToApi(copy, copy.book),
  });
}

async function createCopy(req, res) {
  const { book_id, barcode, condition, status, shelf_location } = req.body;
  try {
    const copy = await withMongoTransaction(async (session) => {
      const book = await CatalogBook.findOne({ libraryId: book_id }).session(session);
      if (!book) {
        throw new AppError('Referenced book does not exist.', 404, 'BOOK_NOT_FOUND');
      }

      const libraryId = await nextLibraryId('copies', session);
      const [created] = await CatalogCopy.create(
        [{
          libraryId,
          bookId: book.libraryId,
          book: book._id,
          barcode,
          condition,
          status,
          shelfLocation: shelf_location,
        }],
        { session },
      );
      await syncBookCopyCounts(book.libraryId, session);
      return created;
    });

    return sendSuccess(res, {
      statusCode: 201,
      message: 'Copy added successfully.',
      data: copyToApi(copy),
    });
  } catch (err) {
    if (isDuplicateKey(err)) {
      throw new AppError(`Copy with barcode '${barcode}' already exists.`, 409, 'BARCODE_EXISTS');
    }
    throw err;
  }
}

async function updateCopy(req, res) {
  const copyId = Number(req.params.id);
  const copy = await withMongoTransaction(async (session) => {
    const existing = await CatalogCopy.findOne({ libraryId: copyId }).session(session);
    if (!existing) {
      throw new AppError('Copy not found.', 404, 'COPY_NOT_FOUND');
    }

    for (const field of ['condition', 'status', 'shelf_location']) {
      if (req.body[field] !== undefined) {
        existing[field === 'shelf_location' ? 'shelfLocation' : field] = req.body[field];
      }
    }
    await existing.save({ session });
    await syncBookCopyCounts(existing.bookId, session);
    return existing;
  });

  return sendSuccess(res, {
    message: 'Copy updated successfully.',
    data: copyToApi(copy),
  });
}

async function deleteCopy(req, res) {
  const copyId = Number(req.params.id);
  await withMongoTransaction(async (session) => {
    const copy = await CatalogCopy.findOne({ libraryId: copyId }).session(session);
    if (!copy) {
      throw new AppError('Copy not found.', 404, 'COPY_NOT_FOUND');
    }
    if (copy.status === 'loaned' || await CatalogLoan.exists({ copyId }).session(session)) {
      throw new AppError('Cannot delete a copy with loan history.', 409, 'COPY_ON_LOAN');
    }

    await copy.deleteOne({ session });
    await syncBookCopyCounts(copy.bookId, session);
  });

  return sendSuccess(res, {
    message: 'Copy deleted successfully.',
    data: { id: copyId },
  });
}

module.exports = { listCopies, getCopyById, createCopy, updateCopy, deleteCopy };
