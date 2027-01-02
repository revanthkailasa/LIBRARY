'use strict';

const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Readable, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const tempDir = require('node:fs').mkdtempSync(path.join(os.tmpdir(), 'campus-library-test-'));
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-key-at-least-32-chars';
process.env.UPLOAD_DIR = path.join(tempDir, 'uploads');
process.env.EXPORT_DIR = path.join(tempDir, 'exports');
process.env.LOG_DIR = path.join(tempDir, 'logs');
process.env.MONGODB_URI = '';

const { createApp } = require('../src/app');
const { isValidIsbn, normalizeIsbn } = require('../src/utils/isbn');
const { createLineSplitTransform } = require('../src/streams/bookImportStream');
const { calculateDaysOverdue, createOverdueCsvTransform } = require('../src/streams/overdueExportStream');
const CatalogBook = require('../src/models/Book');
const CatalogCopy = require('../src/models/Copy');
const bookController = require('../src/controllers/book.controller');

let server;
let baseUrl;

describe('Campus Library API', () => {
  before(async () => {
    server = http.createServer(createApp());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('serves the health check at both local and Vercel API paths', async () => {
    for (const route of ['/health', '/api/health']) {
      const response = await fetch(`${baseUrl}${route}`);
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data.status, 'ok');
    }
  });

  it('normalizes and validates ISBN-10 and ISBN-13 values', () => {
    assert.equal(normalizeIsbn('978-0-13-235088-4'), '9780132350884');
    assert.equal(isValidIsbn('9780132350884'), true);
    assert.equal(isValidIsbn('0-201-61622-X'), true);
    assert.equal(isValidIsbn('9780132350885'), false);
  });

  it('splits CSV lines across chunk boundaries without retaining the line break', async () => {
    const lines = [];
    await pipeline(
      Readable.from([Buffer.from('first\r'), Buffer.from('\nsecond\nthird')]),
      createLineSplitTransform(),
      new Writable({
        objectMode: true,
        write(line, encoding, callback) {
          lines.push(line);
          callback();
        },
      }),
    );
    assert.deepEqual(lines, ['first', 'second', 'third']);
  });

  it('produces an overdue CSV with a matching calculated fine', async () => {
    const dueDate = new Date(Date.now() - 3.5 * 86400000).toISOString();
    const daysOverdue = calculateDaysOverdue(dueDate);
    const chunks = [];
    await pipeline(
      Readable.from([{
        loan_id: 7,
        isbn: '9780132350884',
        book_title: 'Library Book',
        book_author: 'Test Author',
        copy_barcode: 'COPY-7',
        membership_number: 'MEM-7',
        member_name: 'Test Member',
        member_email: 'member@example.edu',
        issued_at: dueDate,
        due_date: dueDate,
      }]),
      createOverdueCsvTransform(2.5),
      new Writable({
        write(chunk, encoding, callback) {
          chunks.push(chunk.toString());
          callback();
        },
      }),
    );

    const csv = chunks.join('');
    assert.match(csv, /loan_id,isbn,book_title/);
    const row = csv.trim().split('\n')[1].split(',');
    assert.equal(Number(row[10]), daysOverdue);
    assert.equal(Number(row[11]), Number((daysOverdue * 2.5).toFixed(2)));
  });

  it('rejects invalid book data through the Atlas model schema', () => {
    const invalidBook = new CatalogBook({
      libraryId: 1,
      isbn: '9780132350885',
      title: 'Bad book',
      author: 'Test Author',
      genre: 'Testing',
      publicationYear: 2020,
      totalCopies: 1,
      availableCopies: 2,
    });
    const validationError = invalidBook.validateSync();
    assert.ok(validationError);
    assert.ok(validationError.errors.isbn);
    assert.ok(validationError.errors.availableCopies);
  });

  it('returns book details and copies without requiring a MongoDB session', async () => {
    const originalFindOne = CatalogBook.findOne;
    const originalFindCopies = CatalogCopy.find;
    CatalogBook.findOne = () => ({
      _id: '507f1f77bcf86cd799439011',
      libraryId: 7,
      isbn: '9780132350884',
      title: 'Test Book',
      author: 'Test Author',
      genre: 'Testing',
      publicationYear: 2020,
      totalCopies: 1,
      availableCopies: 1,
      popularityScore: 0,
      timesBorrowed: 0,
      tags: [],
    });
    CatalogCopy.find = () => ({
      sort: async () => [{
        libraryId: 12,
        bookId: 7,
        barcode: 'COPY-12',
        condition: 'good',
        status: 'available',
        shelfLocation: 'GEN-A1',
      }],
    });

    try {
      const res = {
        statusCode: 200,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.payload = payload;
          return this;
        },
      };
      await bookController.getBookById({ params: { id: '7' } }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.payload.data.title, 'Test Book');
      assert.equal(res.payload.data.copies[0].barcode, 'COPY-12');
    } finally {
      CatalogBook.findOne = originalFindOne;
      CatalogCopy.find = originalFindCopies;
    }
  });
});
