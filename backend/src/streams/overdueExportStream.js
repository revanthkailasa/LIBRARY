'use strict';

/**
 * Owner: Gampa Sai Pratheek
 * Streams overdue loans from SQLite through a Transform stream into a daily CSV report
 * (and optionally straight to an HTTP response) without loading all rows into memory.
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { env } = require('../config/env');
const { getDb } = require('../db/sqlite');
const { toCsvRow } = require('../utils/csv');

const BATCH_SIZE = 100;

function getTodayStamp() {
  return new Date().toISOString().slice(0, 10);
}

function calculateDaysOverdue(dueDateIso) {
  const dueMs = Date.parse(dueDateIso);
  const nowMs = Date.now();
  if (Number.isNaN(dueMs) || nowMs <= dueMs) {
    return 0;
  }
  return Math.ceil((nowMs - dueMs) / (1000 * 60 * 60 * 24));
}

function createOverdueQueryReadable() {
  const db = getDb();
  let offset = 0;
  let buffer = [];
  let exhausted = false;

  const stmt = db.prepare(`
    SELECT
      l.id AS loan_id,
      l.due_date,
      l.issued_at,
      l.status AS loan_status,
      b.isbn,
      b.title AS book_title,
      b.author AS book_author,
      c.barcode AS copy_barcode,
      m.membership_number,
      m.name AS member_name,
      m.email AS member_email
    FROM loans l
    INNER JOIN books b ON b.id = l.book_id
    INNER JOIN copies c ON c.id = l.copy_id
    INNER JOIN members m ON m.id = l.member_id
    WHERE l.returned_at IS NULL
      AND datetime(l.due_date) < datetime('now')
    ORDER BY l.due_date ASC
    LIMIT ? OFFSET ?
  `);

  return new Readable({
    objectMode: true,
    read() {
      if (buffer.length === 0 && !exhausted) {
        const rows = stmt.all(BATCH_SIZE, offset);
        offset += rows.length;
        if (rows.length < BATCH_SIZE) {
          exhausted = true;
        }
        buffer = rows;
      }

      if (buffer.length === 0) {
        this.push(null);
      } else {
        this.push(buffer.shift());
      }
    },
  });
}

function createOverdueCsvTransform(fineRatePerDay = env.fineRatePerDay) {
  let headerWritten = false;
  let rowCount = 0;

  const transform = new Transform({
    writableObjectMode: true,
    transform(row, encoding, callback) {
      if (!headerWritten) {
        headerWritten = true;
        this.push(
          toCsvRow([
            'loan_id',
            'isbn',
            'book_title',
            'book_author',
            'copy_barcode',
            'membership_number',
            'member_name',
            'member_email',
            'issued_at',
            'due_date',
            'days_overdue',
            'estimated_fine',
          ]),
        );
      }

      const daysOverdue = calculateDaysOverdue(row.due_date);
      const estimatedFine = Number((daysOverdue * fineRatePerDay).toFixed(2));
      rowCount += 1;

      this.push(
        toCsvRow([
          row.loan_id,
          row.isbn,
          row.book_title,
          row.book_author,
          row.copy_barcode,
          row.membership_number,
          row.member_name,
          row.member_email,
          row.issued_at,
          row.due_date,
          daysOverdue,
          estimatedFine,
        ]),
      );
      callback();
    },
    flush(callback) {
      if (!headerWritten) {
        this.push(
          toCsvRow([
            'loan_id',
            'isbn',
            'book_title',
            'book_author',
            'copy_barcode',
            'membership_number',
            'member_name',
            'member_email',
            'issued_at',
            'due_date',
            'days_overdue',
            'estimated_fine',
          ]),
        );
      }
      callback();
    },
  });

  transform.getRowCount = () => rowCount;
  return transform;
}

async function generateOverdueCsvReport() {
  await fsp.mkdir(env.exportDir, { recursive: true });
  const fileName = `overdue-loans-${getTodayStamp()}.csv`;
  const filePath = path.join(env.exportDir, fileName);

  const csvTransform = createOverdueCsvTransform();
  await pipeline(
    createOverdueQueryReadable(),
    csvTransform,
    fs.createWriteStream(filePath, { encoding: 'utf8', flags: 'w' }),
  );

  const fileStat = await fsp.stat(filePath);
  return {
    fileName,
    relativePath: `exports/${fileName}`,
    filePath,
    overdueCount: csvTransform.getRowCount(),
    sizeBytes: fileStat.size,
  };
}

module.exports = {
  calculateDaysOverdue,
  createOverdueQueryReadable,
  createOverdueCsvTransform,
  generateOverdueCsvReport,
};
