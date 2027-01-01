'use strict';

/**
 * Idempotent SQLite seed script populating realistic sample records across all 6 tables:
 * members (admin, librarian, 2 members), books (8 books with valid ISBNs), copies,
 * loans (active + overdue + returned), reservations, and fines.
 */
const bcrypt = require('bcryptjs');
const { env } = require('../src/config/env');
const { initSqlite, closeSqlite, syncBookCopyCounts } = require('../src/db/sqlite');

const SEED_BOOKS = [
  {
    isbn: '9780132350884',
    title: 'Clean Code: A Handbook of Agile Software Craftsmanship',
    author: 'Robert C. Martin',
    genre: 'Software Engineering',
    publication_year: 2008,
    publisher: 'Prentice Hall',
    description: 'Practical principles and patterns for writing readable, maintainable code.',
    times_borrowed: 42,
    copies: [
      { barcode: 'LIB-CC-001', shelf: 'CS-A1', condition: 'good', status: 'available' },
      { barcode: 'LIB-CC-002', shelf: 'CS-A1', condition: 'fair', status: 'loaned' },
      { barcode: 'LIB-CC-003', shelf: 'CS-A1', condition: 'new', status: 'available' },
    ],
  },
  {
    isbn: '9780135957059',
    title: 'The Pragmatic Programmer',
    author: 'David Thomas & Andrew Hunt',
    genre: 'Software Engineering',
    publication_year: 2019,
    publisher: 'Addison-Wesley',
    description: '20th anniversary edition covering timeless software engineering craft.',
    times_borrowed: 37,
    copies: [
      { barcode: 'LIB-PP-001', shelf: 'CS-A2', condition: 'new', status: 'available' },
      { barcode: 'LIB-PP-002', shelf: 'CS-A2', condition: 'good', status: 'loaned' },
    ],
  },
  {
    isbn: '9780262046305',
    title: 'Introduction to Algorithms',
    author: 'Thomas H. Cormen',
    genre: 'Computer Science',
    publication_year: 2022,
    publisher: 'MIT Press',
    description: 'Comprehensive textbook on data structures and algorithm design (CLRS 4th Ed.).',
    times_borrowed: 58,
    copies: [
      { barcode: 'LIB-CLRS-001', shelf: 'CS-B1', condition: 'good', status: 'loaned' },
      { barcode: 'LIB-CLRS-002', shelf: 'CS-B1', condition: 'good', status: 'available' },
    ],
  },
  {
    isbn: '9781491950357',
    title: 'Designing Data-Intensive Applications',
    author: 'Martin Kleppmann',
    genre: 'Databases',
    publication_year: 2017,
    publisher: "O'Reilly Media",
    description: 'Big ideas behind reliable, scalable, and maintainable data systems.',
    times_borrowed: 64,
    copies: [
      { barcode: 'LIB-DDIA-001', shelf: 'DB-A1', condition: 'good', status: 'available' },
      { barcode: 'LIB-DDIA-002', shelf: 'DB-A1', condition: 'fair', status: 'available' },
    ],
  },
  {
    isbn: '9780596517748',
    title: 'JavaScript: The Good Parts',
    author: 'Douglas Crockford',
    genre: 'Web Development',
    publication_year: 2008,
    publisher: "O'Reilly Media",
    description: 'Unearthing the elegant, expressive core of JavaScript.',
    times_borrowed: 29,
    copies: [
      { barcode: 'LIB-JSGP-001', shelf: 'WEB-A1', condition: 'fair', status: 'available' },
    ],
  },
  {
    isbn: '9780062316097',
    title: 'Sapiens: A Brief History of Humankind',
    author: 'Yuval Noah Harari',
    genre: 'History',
    publication_year: 2014,
    publisher: 'Harper',
    description: 'A sweeping narrative of human evolution, culture, and society.',
    times_borrowed: 51,
    copies: [
      { barcode: 'LIB-SAP-001', shelf: 'HIS-C1', condition: 'good', status: 'available' },
      { barcode: 'LIB-SAP-002', shelf: 'HIS-C1', condition: 'new', status: 'available' },
    ],
  },
  {
    isbn: '9780441172719',
    title: 'Dune',
    author: 'Frank Herbert',
    genre: 'Science Fiction',
    publication_year: 1965,
    publisher: 'Ace Books',
    description: 'Classic science fiction epic set on the desert planet Arrakis.',
    times_borrowed: 47,
    copies: [
      { barcode: 'LIB-DUN-001', shelf: 'FIC-D2', condition: 'good', status: 'loaned' },
    ],
  },
  {
    isbn: '9780143127741',
    title: 'The Body Keeps the Score',
    author: 'Bessel van der Kolk',
    genre: 'Psychology',
    publication_year: 2015,
    publisher: 'Penguin Books',
    description: 'Exploring brain, mind, and body in the healing of trauma.',
    times_borrowed: 23,
    copies: [
      { barcode: 'LIB-BKS-001', shelf: 'PSY-B2', condition: 'new', status: 'available' },
    ],
  },
];

async function seedSqlite() {
  const db = initSqlite();

  const existingMembers = db.prepare('SELECT COUNT(*) AS count FROM members').get().count;
  if (existingMembers > 0) {
    console.log('SQLite database already seeded. Skipping duplicate seed.');
    closeSqlite();
    return;
  }

  const rounds = env.bcryptSaltRounds;
  const adminHash = await bcrypt.hash('Admin@123', rounds);
  const librarianHash = await bcrypt.hash('Librarian@123', rounds);
  const memberHash = await bcrypt.hash('Member@123', rounds);

  const insertMember = db.prepare(`
    INSERT INTO members (name, email, password_hash, role, membership_number, phone, status)
    VALUES (?, ?, ?, ?, ?, ?, 'active')
  `);

  const adminId = Number(
    insertMember.run('Library Admin', 'admin@campus.edu', adminHash, 'admin', 'ADM-0001', '9000000001')
      .lastInsertRowid,
  );
  const librarianId = Number(
    insertMember.run('Campus Librarian', 'librarian@campus.edu', librarianHash, 'librarian', 'LIB-0001', '9000000002')
      .lastInsertRowid,
  );
  const member1Id = Number(
    insertMember.run('Kailasa Revanth', 'revanth@campus.edu', memberHash, 'member', 'MEM-1001', '9000000003')
      .lastInsertRowid,
  );
  const member2Id = Number(
    insertMember.run('Ananya Sharma', 'ananya@campus.edu', memberHash, 'member', 'MEM-1002', '9000000004')
      .lastInsertRowid,
  );

  const insertBook = db.prepare(`
    INSERT INTO books (isbn, title, author, genre, publication_year, publisher, description, times_borrowed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertCopy = db.prepare(`
    INSERT INTO copies (book_id, barcode, condition, status, shelf_location)
    VALUES (?, ?, ?, ?, ?)
  `);

  const bookMap = {};
  const copyMap = {};

  for (const b of SEED_BOOKS) {
    const bookId = Number(
      insertBook.run(b.isbn, b.title, b.author, b.genre, b.publication_year, b.publisher, b.description, b.times_borrowed)
        .lastInsertRowid,
    );
    bookMap[b.isbn] = bookId;
    for (const c of b.copies) {
      const copyId = Number(insertCopy.run(bookId, c.barcode, c.condition, c.status, c.shelf).lastInsertRowid);
      copyMap[c.barcode] = copyId;
    }
    syncBookCopyCounts(bookId);
  }

  const now = new Date();
  const isoDaysOffset = (days) => new Date(now.getTime() + days * 86400000).toISOString();

  const insertLoan = db.prepare(`
    INSERT INTO loans (copy_id, book_id, member_id, issued_by, issued_at, due_date, returned_at, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // 1. Active loan (not due yet)
  insertLoan.run(
    copyMap['LIB-CC-002'],
    bookMap['9780132350884'],
    member1Id,
    librarianId,
    isoDaysOffset(-3),
    isoDaysOffset(11),
    null,
    'active',
  );

  // 2. Overdue loan (due 6 days ago -> great for daily overdue CSV export!)
  const overdueLoan1 = Number(
    insertLoan.run(
      copyMap['LIB-CLRS-001'],
      bookMap['9780262046305'],
      member1Id,
      librarianId,
      isoDaysOffset(-20),
      isoDaysOffset(-6),
      null,
      'overdue',
    ).lastInsertRowid,
  );

  // 3. Overdue loan 2 (due 12 days ago)
  const overdueLoan2 = Number(
    insertLoan.run(
      copyMap['LIB-PP-002'],
      bookMap['9780135957059'],
      member2Id,
      adminId,
      isoDaysOffset(-26),
      isoDaysOffset(-12),
      null,
      'overdue',
    ).lastInsertRowid,
  );

  // 4. Active loan on Dune (so available_copies === 0 for availability filtering)
  insertLoan.run(
    copyMap['LIB-DUN-001'],
    bookMap['9780441172719'],
    member2Id,
    librarianId,
    isoDaysOffset(-2),
    isoDaysOffset(12),
    null,
    'active',
  );

  // 5. Returned loan
  insertLoan.run(
    copyMap['LIB-DDIA-001'],
    bookMap['9781491950357'],
    member1Id,
    librarianId,
    isoDaysOffset(-30),
    isoDaysOffset(-16),
    isoDaysOffset(-18),
    'returned',
  );

  // Reservations
  const insertReservation = db.prepare(`
    INSERT INTO reservations (book_id, member_id, reserved_at, expires_at, status, notes)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertReservation.run(
    bookMap['9780441172719'],
    member1Id,
    isoDaysOffset(-1),
    isoDaysOffset(2),
    'pending',
    'Holding until current copy is returned',
  );
  insertReservation.run(
    bookMap['9781491950357'],
    member2Id,
    isoDaysOffset(-5),
    isoDaysOffset(-2),
    'fulfilled',
    'Picked up at front desk',
  );

  // Fines
  const insertFine = db.prepare(`
    INSERT INTO fines (loan_id, member_id, amount, reason, status, issued_at, paid_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  insertFine.run(
    overdueLoan1,
    member1Id,
    30,
    'Late return fine (6 days overdue @ 5/day)',
    'unpaid',
    isoDaysOffset(0),
    null,
  );
  insertFine.run(
    overdueLoan2,
    member2Id,
    60,
    'Late return fine (12 days overdue @ 5/day)',
    'paid',
    isoDaysOffset(-2),
    isoDaysOffset(-1),
  );

  console.log('SQLite seeded successfully with 4 members, 8 books, 14 copies, 5 loans, 2 reservations, and 2 fines.');
  console.log('Demo credentials:');
  console.log('  Admin:     admin@campus.edu / Admin@123');
  console.log('  Librarian: librarian@campus.edu / Librarian@123');
  console.log('  Member:    revanth@campus.edu / Member@123');
  console.log('  Member 2:  ananya@campus.edu / Member@123');

  closeSqlite();
}

seedSqlite().catch((err) => {
  console.error('SQLite seed failed:', err);
  process.exit(1);
});
