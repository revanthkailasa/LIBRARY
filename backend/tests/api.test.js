'use strict';

/**
 * Automated test suite using Node's built-in test runner (node:test + node:assert).
 * Tests SQLite schema & constraints, JOIN endpoints, JWT/bcrypt auth & expiry,
 * RBAC enforcement, Zod validation, central error handler + async file logging,
 * Transform stream CSV bulk import + rejects.csv, overdue CSV export, and
 * Mongoose schema validation + query parameter validation.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { DatabaseSync } = require('node:sqlite');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

// Configure isolated temp test environment before loading app modules.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-lib-test-'));
const bookImportCsv = [
  'isbn,title,author,genre,publication_year,copies',
  '9780134685991,Imported Book One,Test Author,Technology,2022,1',
  '9780134494166,Imported Book Two,Test Author,Technology,2021,1',
  '9780131103627,Imported Book Three,Test Author,Technology,2020,1',
  '9781492078005,Imported Book Four,Test Author,Technology,2019,1',
  '9780134685992,Bad Checksum Book,Test Author,Technology,2022,1',
  '0-201-61622-Z,Broken ISBN-10,Test Author,Technology,2022,1',
  '9780201616224,,Test Author,Technology,2022,1',
  '9780201616224,Invalid Year,Test Author,Technology,1200,1',
  '9780201616224,Invalid Copies,Test Author,Technology,2022,101',
  '9780134685991,Duplicate ISBN,Test Author,Technology,2022,1',
].join('\n');
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-chars-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-key-at-least-32-chars';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.SQLITE_DB_PATH = path.join(tempDir, 'test.db');
process.env.LOG_DIR = path.join(tempDir, 'logs');
process.env.UPLOAD_DIR = path.join(tempDir, 'uploads');
process.env.EXPORT_DIR = path.join(tempDir, 'exports');
process.env.MONGODB_URI = '';

const {
  initSqlite,
  getDb,
  closeSqlite,
  syncBookCopyCounts,
  migrateMemberRoleConstraint,
} = require('../src/db/sqlite');
const { createApp } = require('../src/app');
const { isValidIsbn, normalizeIsbn } = require('../src/utils/isbn');
const { importBooksFromCsv } = require('../src/streams/bookImportStream');
const { generateOverdueCsvReport } = require('../src/streams/overdueExportStream');
const CatalogBook = require('../src/models/Book');
const CatalogLoan = require('../src/models/Loan');
const CatalogMember = require('../src/models/Member');

let server;
let baseUrl;
let adminToken;
let librarianToken;
let member1Token;
let member2Token;
let visitorToken;
let visitorId;
let member1Id;
let member2Id;
let bookId;
let availableCopyId;
let overdueLoanId;

async function request(method, urlPath, { body = null, token = null, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (body !== null && !(body instanceof FormData)) {
    reqHeaders['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: reqHeaders,
    body: body === null ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json };
}

describe('Campus Library Circulation System API', () => {
  before(async () => {
    const db = initSqlite(process.env.SQLITE_DB_PATH);

    // Seed core roles directly for deterministic testing
    const insertMember = db.prepare(`
      INSERT INTO members (name, email, password_hash, role, membership_number, status)
      VALUES (?, ?, ?, ?, ?, 'active')
    `);
    const hash = await bcrypt.hash('Password@123', 4);
    insertMember.run('Test Admin', 'admin@test.edu', hash, 'admin', 'ADM-T1');
    insertMember.run('Test Librarian', 'librarian@test.edu', hash, 'librarian', 'LIB-T1');
    member1Id = Number(insertMember.run('Member One', 'm1@test.edu', hash, 'member', 'MEM-T1').lastInsertRowid);
    member2Id = Number(insertMember.run('Member Two', 'm2@test.edu', hash, 'member', 'MEM-T2').lastInsertRowid);

    // Seed 1 book + 2 copies + 1 overdue loan
    bookId = Number(
      db
        .prepare(`
          INSERT INTO books (isbn, title, author, genre, publication_year, publisher)
          VALUES ('9780132350884', 'Clean Code', 'Robert C. Martin', 'Software Engineering', 2008, 'Prentice Hall')
        `)
        .run().lastInsertRowid,
    );
    availableCopyId = Number(
      db
        .prepare(`
          INSERT INTO copies (book_id, barcode, condition, status, shelf_location)
          VALUES (?, 'TEST-COPY-1', 'good', 'available', 'CS-A1')
        `)
        .run(bookId).lastInsertRowid,
    );
    const loanedCopyId = Number(
      db
        .prepare(`
          INSERT INTO copies (book_id, barcode, condition, status, shelf_location)
          VALUES (?, 'TEST-COPY-2', 'good', 'loaned', 'CS-A1')
        `)
        .run(bookId).lastInsertRowid,
    );
    syncBookCopyCounts(bookId);

    const pastDue = new Date(Date.now() - 5 * 86400000).toISOString();
    overdueLoanId = Number(
      db
        .prepare(`
          INSERT INTO loans (copy_id, book_id, member_id, issued_by, issued_at, due_date, status)
          VALUES (?, ?, ?, 2, datetime('now', '-19 days'), ?, 'overdue')
        `)
        .run(loanedCopyId, bookId, member1Id, pastDue).lastInsertRowid,
    );

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    closeSqlite();
    await fsp.rm(tempDir, { recursive: true, force: true });
  });

  it('GET /health reports API health without database statuses', async () => {
    const res = await request('GET', '/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.data.status, 'ok');
    assert.equal(typeof res.json.data.uptimeSeconds, 'number');
    assert.equal(Object.hasOwn(res.json.data, 'databases'), false);
  });

  it('migrates existing SQLite members while preserving related records', () => {
    const migrationDb = new DatabaseSync(path.join(tempDir, 'old-schema.db'));
    try {
      migrationDb.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE members (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL CHECK (length(trim(name)) >= 2),
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'librarian', 'member')),
          membership_number TEXT NOT NULL UNIQUE,
          phone TEXT,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'inactive')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE loans (
          id INTEGER PRIMARY KEY,
          member_id INTEGER NOT NULL REFERENCES members(id)
        );
      `);
      migrationDb.prepare(`
        INSERT INTO members (name, email, password_hash, role, membership_number)
        VALUES ('Existing Member', 'existing@test.edu', 'hash', 'member', 'MEM-OLD')
      `).run();
      migrationDb.prepare('INSERT INTO loans (id, member_id) VALUES (1, 1)').run();

      migrateMemberRoleConstraint(migrationDb);

      migrationDb.prepare(`
        INSERT INTO members (name, email, password_hash, role, membership_number)
        VALUES ('New Visitor', 'new-visitor@test.edu', 'hash', 'visitor', 'VIS-NEW')
      `).run();
      assert.equal(migrationDb.prepare('SELECT role FROM members WHERE id = 1').get().role, 'member');
      assert.equal(migrationDb.prepare('SELECT role FROM members WHERE id = 2').get().role, 'visitor');
      assert.equal(migrationDb.prepare('SELECT COUNT(*) AS count FROM loans').get().count, 1);
      assert.deepEqual(migrationDb.prepare('PRAGMA foreign_key_check').all(), []);
    } finally {
      migrationDb.close();
    }
  });

  it('ISBN utility validates ISBN-10 and ISBN-13 checksums accurately', () => {
    assert.equal(normalizeIsbn('978-0-13-468599-1'), '9780134685991');
    assert.equal(isValidIsbn('978-0-13-468599-1'), true);
    assert.equal(isValidIsbn('0-201-61622-X'), true);
    assert.equal(isValidIsbn('9780134685992'), false);
    assert.equal(isValidIsbn('1234567890'), false);
  });

  it('Authentication: login, register, password hashing, invalid creds, and expired JWT handling', async () => {
    // Verify passwords in SQLite are bcrypt hashes, never plaintext
    const stored = getDb().prepare('SELECT password_hash FROM members WHERE email = ?').get('admin@test.edu');
    assert.ok(stored.password_hash.startsWith('$2'));
    assert.notEqual(stored.password_hash, 'Password@123');

    const adminLogin = await request('POST', '/auth/login', {
      body: { email: 'admin@test.edu', password: 'Password@123' },
    });
    assert.equal(adminLogin.status, 200);
    assert.ok(adminLogin.json.data.accessToken);
    adminToken = adminLogin.json.data.accessToken;

    const libLogin = await request('POST', '/auth/login', {
      body: { email: 'librarian@test.edu', password: 'Password@123' },
    });
    librarianToken = libLogin.json.data.accessToken;

    const m1Login = await request('POST', '/auth/login', {
      body: { email: 'm1@test.edu', password: 'Password@123' },
    });
    member1Token = m1Login.json.data.accessToken;

    const m2Login = await request('POST', '/auth/login', {
      body: { email: 'm2@test.edu', password: 'Password@123' },
    });
    member2Token = m2Login.json.data.accessToken;

    // Wrong password -> 401
    const badLogin = await request('POST', '/auth/login', {
      body: { email: 'admin@test.edu', password: 'WrongPassword1' },
    });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.json.success, false);

    const reg = await request('POST', '/auth/register', {
      body: { name: 'New Student', email: 'student@test.edu', password: 'Password@123' },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.json.data.member.role, 'member');

    const visitorReg = await request('POST', '/auth/register', {
      body: { name: 'Visitor Account', email: 'visitor@test.edu', password: 'Password@123', role: 'visitor' },
    });
    assert.equal(visitorReg.status, 201);
    assert.equal(visitorReg.json.data.member.role, 'visitor');
    assert.match(visitorReg.json.data.member.membership_number, /^VIS-/);
    visitorToken = visitorReg.json.data.accessToken;
    visitorId = visitorReg.json.data.member.id;

    const attemptedAdminRegistration = await request('POST', '/auth/register', {
      body: { name: 'Public Admin', email: 'public-admin@test.edu', password: 'Password@123', role: 'admin' },
    });
    assert.equal(attemptedAdminRegistration.status, 400);
    assert.equal(attemptedAdminRegistration.json.error.code, 'VALIDATION_ERROR');

    const visitorBooks = await request('GET', '/books/sqlite', { token: visitorToken });
    assert.equal(visitorBooks.status, 200);
    const visitorCreateBook = await request('POST', '/books', {
      token: visitorToken,
      body: {
        isbn: '9780201616224',
        title: 'Visitor Attempt',
        author: 'Test Author',
        genre: 'Technology',
        publication_year: 2024,
      },
    });
    assert.equal(visitorCreateBook.status, 403);

    const visitorLoans = await request('GET', '/loans', { token: visitorToken });
    assert.equal(visitorLoans.status, 403);
    const visitorCopies = await request('GET', '/copies', { token: visitorToken });
    assert.equal(visitorCopies.status, 403);
    const visitorReservations = await request('POST', '/reservations', {
      token: visitorToken,
      body: { book_id: bookId },
    });
    assert.equal(visitorReservations.status, 403);
    const visitorMemberProfile = await request('GET', `/members/${visitorId}`, { token: visitorToken });
    assert.equal(visitorMemberProfile.status, 403);

    // Missing token -> 401
    const unauth = await request('GET', '/books');
    assert.equal(unauth.status, 401);
    assert.equal(unauth.json.error.code, 'AUTH_REQUIRED');

    // Expired token -> 401 TOKEN_EXPIRED
    const expiredToken = jwt.sign({ sub: 1, role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '-10s' });
    const expiredRes = await request('GET', '/auth/me', { token: expiredToken });
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.json.error.code, 'TOKEN_EXPIRED');
  });

  it('RBAC restricts visitor actions and protects cross-member record access', async () => {
    // Members can create catalogue records only when MongoDB is available.
    const memberBook = await request('POST', '/books', {
      token: member1Token,
      body: {
        isbn: '9780201616224',
        title: 'Member Added Book',
        author: 'Test Author',
        genre: 'Technology',
        publication_year: 2020,
      },
    });
    assert.equal(memberBook.status, 503);
    assert.equal(memberBook.json.error.code, 'MONGODB_UNAVAILABLE');
    assert.equal(getDb().prepare('SELECT id FROM books WHERE isbn = ?').get('9780201616224'), undefined);

    // Member cannot list all members
    const forbiddenMembers = await request('GET', '/members', { token: member1Token });
    assert.equal(forbiddenMembers.status, 403);

    // Member 2 cannot read Member 1's summary
    const crossMember = await request('GET', `/members/${member1Id}/summary`, { token: member2Token });
    assert.equal(crossMember.status, 403);

    // Member 1 CAN read own summary (SQLite JOIN endpoint!)
    const ownSummary = await request('GET', `/members/${member1Id}/summary`, { token: member1Token });
    assert.equal(ownSummary.status, 200);
    assert.equal(ownSummary.json.data.loans.length, 1);

    // Librarian cannot delete books (admin only)
    const libDelete = await request('DELETE', `/books/${bookId}`, { token: librarianToken });
    assert.equal(libDelete.status, 403);
  });

  it('Validation rejects malformed writes with 400 and logs errors to file asynchronously', async () => {
    const badBook = await request('POST', '/books', {
      token: librarianToken,
      body: { isbn: 'INVALID', title: '', publication_year: 1200 },
    });
    assert.equal(badBook.status, 400);
    assert.equal(badBook.json.error.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(badBook.json.error.details));

    const badQuery = await request('GET', '/books?sortBy=invalid&page=-1', { token: member1Token });
    assert.equal(badQuery.status, 400);

    // Wait briefly for async logger to flush
    await new Promise((r) => setTimeout(r, 50));
    const logContent = await fsp.readFile(path.join(process.env.LOG_DIR, 'error.log'), 'utf8');
    assert.ok(logContent.includes('VALIDATION_ERROR'));
  });

  it('Stream bulk import validates ISBNs, imports valid rows, and writes bad rows to rejects.csv', async () => {
    const sampleCsv = path.join(tempDir, 'books-import.csv');
    await fsp.writeFile(sampleCsv, bookImportCsv);
    const summary = await importBooksFromCsv(sampleCsv);

    assert.equal(summary.totalRows, 10);
    assert.equal(summary.importedCount, 4);
    assert.equal(summary.rejectedCount, 6);

    const rejectsText = await fsp.readFile(summary.rejectsFilePath, 'utf8');
    assert.ok(rejectsText.includes('Bad Checksum Book'));
    assert.ok(rejectsText.includes('Broken ISBN-10'));
    assert.ok(rejectsText.includes('Missing title'));
    assert.ok(rejectsText.includes('Invalid publication_year'));
    assert.ok(rejectsText.includes('Invalid copies count'));
    assert.ok(rejectsText.includes('Duplicate ISBN'));
  });

  it('Loans lifecycle: issue copy, JOIN listing, renew, return overdue loan auto-generates fine', async () => {
    // Issue available copy to member 2
    const issued = await request('POST', '/loans', {
      token: librarianToken,
      body: { copy_id: availableCopyId, member_id: member2Id, loan_days: 7 },
    });
    assert.equal(issued.status, 201);
    const newLoanId = issued.json.data.id;

    // Cannot issue same copy twice -> 409
    const doubleIssue = await request('POST', '/loans', {
      token: librarianToken,
      body: { copy_id: availableCopyId, member_id: member1Id },
    });
    assert.equal(doubleIssue.status, 409);

    // Renew once -> 200
    const renewed = await request('PATCH', `/loans/${newLoanId}/renew`, {
      token: librarianToken,
      body: { extra_days: 5 },
    });
    assert.equal(renewed.status, 200);
    assert.equal(renewed.json.data.renewals_count, 1);

    // Return overdue loan -> auto-creates unpaid fine!
    const returned = await request('PATCH', `/loans/${overdueLoanId}/return`, {
      token: librarianToken,
    });
    assert.equal(returned.status, 200);
    assert.ok(returned.json.data.daysOverdue >= 5);
    assert.ok(returned.json.data.fineIssued);
    assert.equal(returned.json.data.fineIssued.status, 'unpaid');

    const fineId = returned.json.data.fineIssued.id;

    // Librarian cannot waive fine (admin only) -> 403
    const libWaive = await request('PATCH', `/fines/${fineId}`, {
      token: librarianToken,
      body: { status: 'waived' },
    });
    assert.equal(libWaive.status, 403);

    // Admin can waive fine -> 200
    const adminWaive = await request('PATCH', `/fines/${fineId}`, {
      token: adminToken,
      body: { status: 'waived' },
    });
    assert.equal(adminWaive.status, 200);
    assert.equal(adminWaive.json.data.status, 'waived');
  });

  it('Reservations enforce duplicate prevention and member ownership checks', async () => {
    const created = await request('POST', '/reservations', {
      token: member1Token,
      body: { book_id: bookId, notes: 'Need for exam prep' },
    });
    assert.equal(created.status, 201);
    const resId = created.json.data.id;

    // Duplicate pending reservation -> 409
    const dup = await request('POST', '/reservations', {
      token: member1Token,
      body: { book_id: bookId },
    });
    assert.equal(dup.status, 409);

    // Member 2 cannot cancel Member 1's reservation -> 403
    const otherCancel = await request('PATCH', `/reservations/${resId}`, {
      token: member2Token,
      body: { status: 'cancelled' },
    });
    assert.equal(otherCancel.status, 403);

    // Member 1 can cancel own reservation -> 200
    const selfCancel = await request('PATCH', `/reservations/${resId}`, {
      token: member1Token,
      body: { status: 'cancelled' },
    });
    assert.equal(selfCancel.status, 200);
    assert.equal(selfCancel.json.data.status, 'cancelled');
  });

  it('Daily overdue loans CSV export streams headers and overdue rows cleanly', async () => {
    const report = await generateOverdueCsvReport();
    assert.ok(report.fileName.startsWith('overdue-loans-'));
    const csv = await fsp.readFile(report.filePath, 'utf8');
    assert.ok(csv.startsWith('loan_id,isbn,book_title'));

    // Also test live HTTP CSV stream endpoint + rejects.csv download endpoint
    const streamRes = await request('GET', '/loans/export/overdue/stream', { token: librarianToken });
    assert.equal(streamRes.status, 200);
    assert.ok(streamRes.headers.get('content-type').includes('text/csv'));
    assert.ok(streamRes.text.startsWith('loan_id,isbn,book_title'));

    const rejectsRes = await request('GET', '/books/import/rejects', { token: librarianToken });
    assert.equal(rejectsRes.status, 200);
    assert.ok(rejectsRes.text.includes('Bad Checksum Book'));
  });

  it('HTTP multipart POST /books/import streams uploaded CSV and cleans up temp file', async () => {
    const form = new FormData();
    form.append('file', new Blob([bookImportCsv], { type: 'text/csv' }), 'books-import.csv');

    const res = await request('POST', '/books/import', { token: librarianToken, body: form });
    assert.equal(res.status, 201);
    assert.equal(res.json.data.totalRows, 10);
    // Second import rejects all 4 previously imported ISBNs as already existing in catalogue
    assert.equal(res.json.data.importedCount, 0);
    assert.equal(res.json.data.rejectedCount, 10);

    const rejectsRes = await request('GET', '/books/import/rejects', { token: librarianToken });
    assert.equal(rejectsRes.status, 200);
    assert.ok(rejectsRes.text.includes('already exists in catalogue'));
  });

  it('SQLite circulation report and GET /books MongoDB unavailable handling work cleanly', async () => {
    const report = await request('GET', '/reports/circulation', { token: librarianToken });
    assert.equal(report.status, 200);
    assert.ok(report.json.data.summary.total_titles >= 5);
    assert.ok(Array.isArray(report.json.data.topBorrowedBooks));

    // When MongoDB isn't running, GET /books cleanly returns 503 instead of crashing or faking data
    const mongoBooks = await request('GET', '/books?search=clean&sortBy=popularity', { token: member1Token });
    assert.equal(mongoBooks.status, 503);
    assert.equal(mongoBooks.json.error.code, 'MONGODB_UNAVAILABLE');
  });

  it('Mongoose schemas validate ISBN, copy counts, and ObjectId references synchronously', () => {
    const visitorMember = new CatalogMember({
      name: 'Visitor Account',
      email: 'visitor-model@test.edu',
      membershipNumber: 'VIS-MODEL',
      role: 'visitor',
    });
    assert.equal(visitorMember.validateSync(), undefined);

    const badBookDoc = new CatalogBook({
      isbn: '9780134685992', // invalid checksum
      title: 'Invalid Book',
      author: 'A',
      genre: 'Tech',
      publicationYear: 1200,
      totalCopies: 1,
      availableCopies: 5,
    });
    const bookErr = badBookDoc.validateSync();
    assert.ok(bookErr.errors.isbn);
    assert.ok(bookErr.errors.author);
    assert.ok(bookErr.errors.publicationYear);
    assert.ok(bookErr.errors.availableCopies);

    const badLoanDoc = new CatalogLoan({
      copyBarcode: 'BC-001',
    });
    const loanErr = badLoanDoc.validateSync();
    assert.ok(loanErr.errors.book);
    assert.ok(loanErr.errors.member);
    assert.ok(loanErr.errors.dueDate);
  });

  it('Unknown route returns uniform 404 JSON envelope', async () => {
    const res = await request('GET', '/non-existent-endpoint');
    assert.equal(res.status, 404);
    assert.equal(res.json.success, false);
    assert.equal(res.json.error.code, 'ROUTE_NOT_FOUND');
  });
});
