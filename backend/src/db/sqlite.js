'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { env } = require('../config/env');

let dbInstance = null;

const SCHEMA_SQL = `
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK (length(trim(name)) >= 2),
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'librarian', 'member', 'visitor')),
    membership_number TEXT NOT NULL UNIQUE,
    phone TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'inactive')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    isbn TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL CHECK (length(trim(title)) >= 1),
    author TEXT NOT NULL CHECK (length(trim(author)) >= 1),
    genre TEXT NOT NULL CHECK (length(trim(genre)) >= 1),
    publication_year INTEGER NOT NULL CHECK (publication_year BETWEEN 1450 AND 2100),
    publisher TEXT,
    description TEXT,
    total_copies INTEGER NOT NULL DEFAULT 0 CHECK (total_copies >= 0),
    available_copies INTEGER NOT NULL DEFAULT 0 CHECK (available_copies >= 0),
    times_borrowed INTEGER NOT NULL DEFAULT 0 CHECK (times_borrowed >= 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (available_copies <= total_copies)
  );

  CREATE TABLE IF NOT EXISTS copies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL,
    barcode TEXT NOT NULL UNIQUE,
    condition TEXT NOT NULL DEFAULT 'good' CHECK (condition IN ('new', 'good', 'fair', 'damaged')),
    status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'loaned', 'reserved', 'maintenance', 'lost')),
    shelf_location TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS loans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    copy_id INTEGER NOT NULL,
    book_id INTEGER NOT NULL,
    member_id INTEGER NOT NULL,
    issued_by INTEGER NOT NULL,
    issued_at TEXT NOT NULL DEFAULT (datetime('now')),
    due_date TEXT NOT NULL,
    returned_at TEXT,
    renewals_count INTEGER NOT NULL DEFAULT 0 CHECK (renewals_count >= 0),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'returned', 'overdue')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (copy_id) REFERENCES copies(id) ON DELETE RESTRICT,
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE RESTRICT,
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE RESTRICT,
    FOREIGN KEY (issued_by) REFERENCES members(id) ON DELETE RESTRICT
  );

  CREATE TABLE IF NOT EXISTS reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL,
    member_id INTEGER NOT NULL,
    reserved_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'fulfilled', 'cancelled', 'expired')),
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS fines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    loan_id INTEGER NOT NULL,
    member_id INTEGER NOT NULL,
    amount REAL NOT NULL CHECK (amount >= 0),
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid', 'waived')),
    issued_at TEXT NOT NULL DEFAULT (datetime('now')),
    paid_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE RESTRICT,
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE RESTRICT
  );

  CREATE INDEX IF NOT EXISTS idx_books_genre ON books(genre);
  CREATE INDEX IF NOT EXISTS idx_books_year ON books(publication_year);
  CREATE INDEX IF NOT EXISTS idx_copies_book_status ON copies(book_id, status);
  CREATE INDEX IF NOT EXISTS idx_loans_member_status ON loans(member_id, status);
  CREATE INDEX IF NOT EXISTS idx_loans_due_date ON loans(due_date);
  CREATE INDEX IF NOT EXISTS idx_reservations_book_status ON reservations(book_id, status);
  CREATE INDEX IF NOT EXISTS idx_fines_member_status ON fines(member_id, status);
`;

function migrateMemberRoleConstraint(db) {
  const memberTable = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'members'").get();
  if (memberTable.sql.includes("'visitor'")) {
    return;
  }

  db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
  try {
    db.exec(`
      CREATE TABLE members_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL CHECK (length(trim(name)) >= 2),
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'librarian', 'member', 'visitor')),
        membership_number TEXT NOT NULL UNIQUE,
        phone TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'inactive')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      INSERT INTO members_new (
        id, name, email, password_hash, role, membership_number, phone, status, created_at, updated_at
      )
      SELECT id, name, email, password_hash, role, membership_number, phone, status, created_at, updated_at
      FROM members;

      DROP TABLE members;
      ALTER TABLE members_new RENAME TO members;
      COMMIT;
    `);
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }

  const violations = db.prepare('PRAGMA foreign_key_check').all();
  if (violations.length > 0) {
    throw new Error('SQLite member role migration left foreign key violations.');
  }
}

function initSqlite(dbPath = env.sqliteDbPath) {
  if (dbInstance) {
    return dbInstance;
  }
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA_SQL);
  migrateMemberRoleConstraint(db);
  dbInstance = db;
  return dbInstance;
}

function getDb() {
  if (!dbInstance) {
    return initSqlite();
  }
  return dbInstance;
}

function closeSqlite() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

/**
 * Recomputes total_copies and available_copies for a book from its physical copies.
 */
function syncBookCopyCounts(bookId) {
  const db = getDb();
  db.prepare(`
    UPDATE books
    SET total_copies = (SELECT COUNT(*) FROM copies WHERE book_id = ?),
        available_copies = (SELECT COUNT(*) FROM copies WHERE book_id = ? AND status = 'available'),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(bookId, bookId, bookId);
}

/**
 * Executes a callback inside an atomic SQLite transaction.
 */
function withTransaction(fn) {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = {
  initSqlite,
  getDb,
  closeSqlite,
  syncBookCopyCounts,
  withTransaction,
  migrateMemberRoleConstraint,
};
