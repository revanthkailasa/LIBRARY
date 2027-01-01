'use strict';

/**
 * Owner: Ganugula Ayyappa
 * Physical book copies controller (SQLite JOIN with books + MongoDB copy-count sync).
 */
const { getDb, syncBookCopyCounts, withTransaction } = require('../db/sqlite');
const { isMongoConnected } = require('../db/mongo');
const CatalogBook = require('../models/Book');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

async function syncMongoCountsForBook(bookId) {
  if (!isMongoConnected()) return;
  const db = getDb();
  const book = db.prepare('SELECT isbn, total_copies, available_copies FROM books WHERE id = ?').get(bookId);
  if (!book) return;
  await CatalogBook.findOneAndUpdate(
    { isbn: book.isbn },
    { $set: { totalCopies: book.total_copies, availableCopies: book.available_copies } },
  );
}

/**
 * SQLite JOIN endpoint: lists physical copies joined with book title, author, and ISBN.
 */
async function listCopies(req, res) {
  const { book_id, status, page, limit } = req.query;
  const db = getDb();

  const clauses = [];
  const params = [];

  if (book_id) {
    clauses.push('c.book_id = ?');
    params.push(book_id);
  }
  if (status) {
    clauses.push('c.status = ?');
    params.push(status);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const totalItems = db
    .prepare(`SELECT COUNT(*) AS count FROM copies c ${whereSql}`)
    .get(...params).count;

  const copies = db
    .prepare(`
      SELECT
        c.id,
        c.book_id,
        c.barcode,
        c.condition,
        c.status,
        c.shelf_location,
        c.created_at,
        b.isbn,
        b.title AS book_title,
        b.author AS book_author,
        b.genre
      FROM copies c
      INNER JOIN books b ON b.id = c.book_id
      ${whereSql}
      ORDER BY c.id DESC
      LIMIT ? OFFSET ?
    `)
    .all(...params, limit, offset);

  return sendSuccess(res, {
    message: 'Copies retrieved successfully.',
    data: copies,
    meta: {
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit) || 1,
    },
  });
}

async function getCopyById(req, res) {
  const db = getDb();
  const copy = db
    .prepare(`
      SELECT
        c.id, c.book_id, c.barcode, c.condition, c.status, c.shelf_location, c.created_at,
        b.isbn, b.title AS book_title, b.author AS book_author
      FROM copies c
      INNER JOIN books b ON b.id = c.book_id
      WHERE c.id = ?
    `)
    .get(req.params.id);

  if (!copy) {
    throw new AppError('Copy not found.', 404, 'COPY_NOT_FOUND');
  }

  return sendSuccess(res, {
    message: 'Copy retrieved successfully.',
    data: copy,
  });
}

async function createCopy(req, res) {
  const { book_id, barcode, condition, status, shelf_location } = req.body;

  const copy = withTransaction((db) => {
    const book = db.prepare('SELECT id FROM books WHERE id = ?').get(book_id);
    if (!book) {
      throw new AppError('Referenced book does not exist.', 404, 'BOOK_NOT_FOUND');
    }

    const existing = db.prepare('SELECT id FROM copies WHERE barcode = ?').get(barcode);
    if (existing) {
      throw new AppError(`Copy with barcode '${barcode}' already exists.`, 409, 'BARCODE_EXISTS');
    }

    const info = db
      .prepare(`
        INSERT INTO copies (book_id, barcode, condition, status, shelf_location)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(book_id, barcode, condition, status, shelf_location);

    syncBookCopyCounts(book_id);
    return db.prepare('SELECT * FROM copies WHERE id = ?').get(Number(info.lastInsertRowid));
  });

  await syncMongoCountsForBook(book_id);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Copy added successfully.',
    data: copy,
  });
}

async function updateCopy(req, res) {
  const copyId = req.params.id;
  const updated = withTransaction((db) => {
    const existing = db.prepare('SELECT * FROM copies WHERE id = ?').get(copyId);
    if (!existing) {
      throw new AppError('Copy not found.', 404, 'COPY_NOT_FOUND');
    }

    const fields = [];
    const params = [];
    for (const col of ['condition', 'status', 'shelf_location']) {
      if (req.body[col] !== undefined) {
        fields.push(`${col} = ?`);
        params.push(req.body[col]);
      }
    }
    fields.push("updated_at = datetime('now')");
    params.push(copyId);

    db.prepare(`UPDATE copies SET ${fields.join(', ')} WHERE id = ?`).run(...params);
    syncBookCopyCounts(existing.book_id);
    return db.prepare('SELECT * FROM copies WHERE id = ?').get(copyId);
  });

  await syncMongoCountsForBook(updated.book_id);

  return sendSuccess(res, {
    message: 'Copy updated successfully.',
    data: updated,
  });
}

async function deleteCopy(req, res) {
  const copyId = req.params.id;

  const bookId = withTransaction((db) => {
    const existing = db.prepare('SELECT id, book_id, status FROM copies WHERE id = ?').get(copyId);
    if (!existing) {
      throw new AppError('Copy not found.', 404, 'COPY_NOT_FOUND');
    }
    if (existing.status === 'loaned') {
      throw new AppError('Cannot delete a copy that is currently loaned out.', 409, 'COPY_ON_LOAN');
    }
    db.prepare('DELETE FROM copies WHERE id = ?').run(copyId);
    syncBookCopyCounts(existing.book_id);
    return existing.book_id;
  });

  await syncMongoCountsForBook(bookId);

  return sendSuccess(res, {
    message: 'Copy deleted successfully.',
    data: { id: copyId },
  });
}

module.exports = { listCopies, getCopyById, createCopy, updateCopy, deleteCopy };
