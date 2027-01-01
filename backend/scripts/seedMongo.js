'use strict';

/**
 * Syncs SQLite seed records into MongoDB (CatalogBook, CatalogMember, CatalogLoan,
 * CatalogReservation, CatalogFine) demonstrating reference ObjectIds and populate().
 */
const { env } = require('../src/config/env');
const { initSqlite, closeSqlite } = require('../src/db/sqlite');
const { connectMongo, disconnectMongo } = require('../src/db/mongo');
const CatalogBook = require('../src/models/Book');
const CatalogMember = require('../src/models/Member');
const CatalogLoan = require('../src/models/Loan');
const CatalogReservation = require('../src/models/Reservation');
const CatalogFine = require('../src/models/Fine');

async function seedMongo() {
  const result = await connectMongo(env.mongodbUri);
  if (!result.connected) {
    console.error(`Cannot connect to MongoDB (${result.reason}). Start MongoDB or update MONGODB_URI in .env.`);
    process.exit(1);
  }

  const db = initSqlite();

  const members = db.prepare('SELECT id, name, email, role, membership_number, status FROM members').all();
  const memberIdMap = new Map();
  for (const m of members) {
    const doc = await CatalogMember.findOneAndUpdate(
      { email: m.email },
      {
        $set: {
          sqliteMemberId: m.id,
          name: m.name,
          email: m.email,
          role: m.role,
          membershipNumber: m.membership_number,
          status: m.status,
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
    memberIdMap.set(m.id, doc._id);
  }

  const books = db.prepare('SELECT * FROM books').all();
  const bookIdMap = new Map();
  for (const b of books) {
    const doc = await CatalogBook.findOneAndUpdate(
      { isbn: b.isbn },
      {
        $set: {
          sqliteBookId: b.id,
          isbn: b.isbn,
          title: b.title,
          author: b.author,
          genre: b.genre,
          publicationYear: b.publication_year,
          description: b.description || '',
          totalCopies: b.total_copies,
          availableCopies: b.available_copies,
          popularityScore: b.times_borrowed,
          tags: [b.genre.toLowerCase()],
          editionInfo: {
            publisher: b.publisher || 'Unknown Publisher',
            language: 'English',
            format: 'paperback',
          },
          ratingsSummary: {
            average: Number((3.8 + (b.id % 12) * 0.1).toFixed(1)),
            count: Math.max(5, Math.floor(b.times_borrowed / 2)),
          },
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
    bookIdMap.set(b.id, doc._id);
  }

  const loans = db
    .prepare(`
      SELECT l.*, c.barcode AS copy_barcode
      FROM loans l
      INNER JOIN copies c ON c.id = l.copy_id
    `)
    .all();

  const loanIdMap = new Map();
  for (const l of loans) {
    const bookRef = bookIdMap.get(l.book_id);
    const memberRef = memberIdMap.get(l.member_id);
    if (!bookRef || !memberRef) continue;

    const doc = await CatalogLoan.findOneAndUpdate(
      { sqliteLoanId: l.id },
      {
        $set: {
          sqliteLoanId: l.id,
          book: bookRef,
          member: memberRef,
          copyBarcode: l.copy_barcode,
          issuedAt: new Date(l.issued_at),
          dueDate: new Date(l.due_date),
          returnedAt: l.returned_at ? new Date(l.returned_at) : null,
          status: l.status,
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
    loanIdMap.set(l.id, doc._id);
  }

  const reservations = db.prepare('SELECT * FROM reservations').all();
  for (const r of reservations) {
    const bookRef = bookIdMap.get(r.book_id);
    const memberRef = memberIdMap.get(r.member_id);
    if (!bookRef || !memberRef) continue;

    await CatalogReservation.findOneAndUpdate(
      { sqliteReservationId: r.id },
      {
        $set: {
          sqliteReservationId: r.id,
          book: bookRef,
          member: memberRef,
          reservedAt: new Date(r.reserved_at),
          expiresAt: new Date(r.expires_at),
          status: r.status,
          notes: r.notes || '',
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
  }

  const fines = db.prepare('SELECT * FROM fines').all();
  for (const f of fines) {
    const loanRef = loanIdMap.get(f.loan_id);
    const memberRef = memberIdMap.get(f.member_id);
    if (!loanRef || !memberRef) continue;

    await CatalogFine.findOneAndUpdate(
      { sqliteFineId: f.id },
      {
        $set: {
          sqliteFineId: f.id,
          loan: loanRef,
          member: memberRef,
          amount: f.amount,
          reason: f.reason,
          status: f.status,
          paidAt: f.paid_at ? new Date(f.paid_at) : null,
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
  }

  console.log(
    `MongoDB synced: ${memberIdMap.size} members, ${bookIdMap.size} books, ${loanIdMap.size} loans, ${reservations.length} reservations, ${fines.length} fines.`,
  );

  closeSqlite();
  await disconnectMongo();
}

seedMongo().catch((err) => {
  console.error('MongoDB seed failed:', err);
  process.exit(1);
});
