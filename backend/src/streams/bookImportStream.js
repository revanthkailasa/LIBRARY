'use strict';

/**
 * Owner: Ganugula Ayyappa
 * Streaming CSV bulk book importer using node:stream Transform + stream/promises pipeline.
 *
 * Key properties for CO4 Streams rubric:
 *  - Never loads the CSV file into memory (reads chunk-by-chunk via fs.createReadStream).
 *  - Splits arbitrary byte chunks into complete lines with a Transform stream.
 *  - Validates each row (required fields, ISBN-10/ISBN-13 checksum, year, copies, duplicates).
 *  - Writes every rejected row + rejection reason to exports/rejects.csv via a writable stream.
 *  - Persists valid books + generated copies inside SQLite (and syncs to MongoDB if connected).
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Transform, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { once } = require('node:events');
const { env } = require('../config/env');
const { getDb, syncBookCopyCounts } = require('../db/sqlite');
const { isMongoConnected } = require('../db/mongo');
const CatalogBook = require('../models/Book');
const { isValidIsbn, normalizeIsbn } = require('../utils/isbn');
const { parseCsvLine, toCsvRow } = require('../utils/csv');
const AppError = require('../utils/AppError');

const REQUIRED_HEADERS = ['isbn', 'title', 'author', 'genre', 'publication_year'];

function createLineSplitTransform() {
  let remainder = '';

  return new Transform({
    readableObjectMode: true,
    transform(chunk, encoding, callback) {
      remainder += chunk.toString('utf8');
      const lines = remainder.split(/\r?\n/);
      remainder = lines.pop() || '';
      for (const line of lines) {
        this.push(line);
      }
      callback();
    },
    flush(callback) {
      if (remainder.length > 0) {
        this.push(remainder);
      }
      callback();
    },
  });
}

async function writeChunkWithBackpressure(stream, data) {
  if (!stream.write(data)) {
    await once(stream, 'drain');
  }
}

function validateAndNormalizeRow(rawFields, headerMap, rowNumber, seenIsbns) {
  const get = (key) => {
    const idx = headerMap[key];
    return idx !== undefined ? (rawFields[idx] || '').trim() : '';
  };

  const isbnRaw = get('isbn');
  const isbn = normalizeIsbn(isbnRaw);
  const title = get('title');
  const author = get('author');
  const genre = get('genre');
  const yearRaw = get('publication_year');
  const publisher = get('publisher') || 'Unknown Publisher';
  const description = get('description') || '';
  const copiesRaw = get('copies');
  const shelfPrefix = get('shelf_location') || 'GEN-A1';

  const errors = [];

  if (!isbn || !isValidIsbn(isbn)) {
    errors.push(`Invalid ISBN checksum ('${isbnRaw || 'empty'}')`);
  } else if (seenIsbns.has(isbn)) {
    errors.push(`Duplicate ISBN '${isbn}' within CSV file`);
  }

  if (!title) errors.push('Missing title');
  if (!author || author.length < 2) errors.push('Missing or invalid author');
  if (!genre) errors.push('Missing genre');

  const publicationYear = Number.parseInt(yearRaw, 10);
  if (!Number.isInteger(publicationYear) || publicationYear < 1450 || publicationYear > 2100) {
    errors.push(`Invalid publication_year ('${yearRaw || 'empty'}')`);
  }

  const copiesCount = copiesRaw === '' ? 1 : Number.parseInt(copiesRaw, 10);
  if (!Number.isInteger(copiesCount) || copiesCount < 0 || copiesCount > 100) {
    errors.push(`Invalid copies count ('${copiesRaw}')`);
  }

  if (errors.length > 0) {
    return { valid: false, reasons: errors };
  }

  seenIsbns.add(isbn);

  return {
    valid: true,
    rowNumber,
    book: {
      isbn,
      title,
      author,
      genre,
      publication_year: publicationYear,
      publisher,
      description,
      copiesCount,
      shelf_location: shelfPrefix,
    },
  };
}

function createBookValidationTransform({ rejectsStream, stats }) {
  let headerMap = null;
  let lineNumber = 0;
  const seenIsbns = new Set();

  return new Transform({
    objectMode: true,
    transform(rawLine, encoding, callback) {
      const line = rawLine.trim();
      lineNumber += 1;

      if (!line) {
        return callback();
      }

      // First non-empty line must be CSV header row
      if (!headerMap) {
        try {
          const headers = parseCsvLine(line).map((h) => h.replace(/^\uFEFF/, '').toLowerCase());
          const missing = REQUIRED_HEADERS.filter((reqCol) => !headers.includes(reqCol));
          if (missing.length > 0) {
            return callback(
              new AppError(
                `CSV header missing required columns: ${missing.join(', ')}`,
                400,
                'INVALID_CSV_HEADER',
                { expected: REQUIRED_HEADERS, received: headers },
              ),
            );
          }
          headerMap = {};
          headers.forEach((col, idx) => {
            headerMap[col] = idx;
          });
          return callback();
        } catch (err) {
          return callback(new AppError(err.message, 400, 'MALFORMED_CSV'));
        }
      }

      stats.totalRows += 1;

      let fields;
      try {
        fields = parseCsvLine(line);
      } catch (err) {
        stats.rejectedCount += 1;
        return writeChunkWithBackpressure(rejectsStream, toCsvRow([lineNumber, line, err.message]))
          .then(() => callback())
          .catch(callback);
      }

      const result = validateAndNormalizeRow(fields, headerMap, lineNumber, seenIsbns);
      if (!result.valid) {
        stats.rejectedCount += 1;
        return writeChunkWithBackpressure(
          rejectsStream,
          toCsvRow([lineNumber, line, result.reasons.join('; ')]),
        )
          .then(() => callback())
          .catch(callback);
      }

      this.push({ rawLine: line, ...result.book });
      return callback();
    },
  });
}

function createBookPersistenceWritable({ rejectsStream, stats }) {
  const db = getDb();
  const findBookStmt = db.prepare('SELECT id FROM books WHERE isbn = ?');
  const insertBookStmt = db.prepare(`
    INSERT INTO books (isbn, title, author, genre, publication_year, publisher, description, total_copies, available_copies)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)
  `);
  const insertCopyStmt = db.prepare(`
    INSERT INTO copies (book_id, barcode, condition, status, shelf_location)
    VALUES (?, ?, 'new', 'available', ?)
  `);

  return new Writable({
    objectMode: true,
    write(record, encoding, callback) {
      const processRecord = async () => {
        const existing = findBookStmt.get(record.isbn);
        if (existing) {
          stats.rejectedCount += 1;
          await writeChunkWithBackpressure(
            rejectsStream,
            toCsvRow([record.rowNumber || '', record.rawLine, `ISBN '${record.isbn}' already exists in catalogue`]),
          );
          return;
        }

        let bookId;
        db.exec('BEGIN IMMEDIATE');
        try {
          const info = insertBookStmt.run(
            record.isbn,
            record.title,
            record.author,
            record.genre,
            record.publication_year,
            record.publisher,
            record.description,
          );
          bookId = Number(info.lastInsertRowid);

          for (let i = 1; i <= record.copiesCount; i += 1) {
            const barcode = `LIB-${record.isbn.slice(-6)}-${String(bookId).padStart(3, '0')}-${String(i).padStart(2, '0')}`;
            insertCopyStmt.run(bookId, barcode, record.shelf_location);
          }

          syncBookCopyCounts(bookId);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          stats.rejectedCount += 1;
          await writeChunkWithBackpressure(
            rejectsStream,
            toCsvRow([record.rowNumber || '', record.rawLine, err.message]),
          );
          return;
        }

        // Sync to MongoDB catalog when connected
        if (isMongoConnected()) {
          await CatalogBook.findOneAndUpdate(
            { isbn: record.isbn },
            {
              $set: {
                sqliteBookId: bookId,
                isbn: record.isbn,
                title: record.title,
                author: record.author,
                genre: record.genre,
                publicationYear: record.publication_year,
                description: record.description,
                totalCopies: record.copiesCount,
                availableCopies: record.copiesCount,
                'editionInfo.publisher': record.publisher,
              },
            },
            { upsert: true, new: true, runValidators: true },
          );
        }

        stats.importedCount += 1;
      };

      processRecord()
        .then(() => callback())
        .catch(callback);
    },
  });
}

async function closeWritableStream(stream) {
  if (!stream || stream.destroyed || stream.writableEnded) {
    return;
  }
  await new Promise((resolve, reject) => {
    stream.once('error', reject);
    stream.once('finish', resolve);
    stream.end();
  });
}

async function importBooksFromCsv(inputFilePath) {
  await fsp.mkdir(env.exportDir, { recursive: true });
  const rejectsFileName = 'rejects.csv';
  const rejectsFilePath = path.join(env.exportDir, rejectsFileName);

  const rejectsStream = fs.createWriteStream(rejectsFilePath, { encoding: 'utf8', flags: 'w' });
  const rejectsReadyPromise = new Promise((resolve, reject) => {
    rejectsStream.once('open', resolve);
    rejectsStream.once('error', reject);
  });
  await rejectsReadyPromise;
  await writeChunkWithBackpressure(rejectsStream, toCsvRow(['line_number', 'raw_row', 'reason']));

  const stats = {
    totalRows: 0,
    importedCount: 0,
    rejectedCount: 0,
    rejectsFile: `exports/${rejectsFileName}`,
    rejectsFilePath,
  };

  try {
    await pipeline(
      fs.createReadStream(inputFilePath, { encoding: 'utf8', highWaterMark: 16 * 1024 }),
      createLineSplitTransform(),
      createBookValidationTransform({ rejectsStream, stats }),
      createBookPersistenceWritable({ rejectsStream, stats }),
    );
  } finally {
    await closeWritableStream(rejectsStream);
  }

  return stats;
}

module.exports = {
  createLineSplitTransform,
  createBookValidationTransform,
  importBooksFromCsv,
};
