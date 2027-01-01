'use strict';

const mongoose = require('mongoose');
const Counter = require('../models/Counter');
const CatalogBook = require('../models/Book');
const CatalogCopy = require('../models/Copy');
const CatalogFine = require('../models/Fine');
const CatalogLoan = require('../models/Loan');
const CatalogMember = require('../models/Member');
const CatalogReservation = require('../models/Reservation');

const counterNames = ['books', 'copies', 'fines', 'loans', 'members', 'reservations'];
const models = [Counter, CatalogBook, CatalogCopy, CatalogFine, CatalogLoan, CatalogMember, CatalogReservation];

async function initializeMongoData() {
  await Promise.all(models.map((model) => model.init()));
  await Promise.all(
    counterNames.map((name) =>
      Counter.updateOne({ _id: name }, { $setOnInsert: { sequence: 0 } }, { upsert: true }),
    ),
  );
}

async function nextLibraryId(name, session) {
  const counter = await Counter.findOneAndUpdate(
    { _id: name },
    { $inc: { sequence: 1 } },
    { new: true, upsert: true, session },
  );
  return counter.sequence;
}

async function withMongoTransaction(callback) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      result = await callback(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function syncBookCopyCounts(bookId, session) {
  const totalCopies = await CatalogCopy.countDocuments({ bookId }).session(session);
  const availableCopies = await CatalogCopy.countDocuments({ bookId, status: 'available' }).session(session);
  await CatalogBook.updateOne(
    { libraryId: bookId },
    { $set: { totalCopies, availableCopies } },
    { session },
  );
}

function isDuplicateKey(err) {
  return err && err.code === 11000;
}

module.exports = {
  initializeMongoData,
  nextLibraryId,
  syncBookCopyCounts,
  withMongoTransaction,
  isDuplicateKey,
};
