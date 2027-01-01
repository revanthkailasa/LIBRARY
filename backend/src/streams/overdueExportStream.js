'use strict';

/**
 * Owner: Gampa Sai Pratheek
 * Streams overdue loans from MongoDB through a Transform stream into a daily CSV report
 * (and optionally straight to an HTTP response) without loading all rows into memory.
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { env } = require('../config/env');
const CatalogLoan = require('../models/Loan');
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
  async function* overdueRows() {
    const cursor = CatalogLoan.find({ returnedAt: null, dueDate: { $lt: new Date() } })
      .populate('book copy member')
      .sort({ dueDate: 1 })
      .cursor({ batchSize: BATCH_SIZE });

    for await (const loan of cursor) {
      yield {
        loan_id: loan.libraryId,
        due_date: loan.dueDate,
        issued_at: loan.issuedAt,
        loan_status: loan.status,
        isbn: loan.book?.isbn || '',
        book_title: loan.book?.title || '',
        book_author: loan.book?.author || '',
        copy_barcode: loan.copy?.barcode || loan.copyBarcode,
        membership_number: loan.member?.membershipNumber || '',
        member_name: loan.member?.name || '',
        member_email: loan.member?.email || '',
      };
    }
  }

  return Readable.from(overdueRows(), { objectMode: true, highWaterMark: BATCH_SIZE });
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
