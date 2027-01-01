'use strict';

const bcrypt = require('bcryptjs');
const { env } = require('../src/config/env');
const { connectMongo, disconnectMongo } = require('../src/db/mongo');
const { initializeMongoData, nextLibraryId, withMongoTransaction } = require('../src/db/mongoData');
const Counter = require('../src/models/Counter');
const CatalogMember = require('../src/models/Member');

async function createFirstAdmin() {
  const { ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_NAME || !ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 14) {
    throw new Error('Set ADMIN_NAME, ADMIN_EMAIL, and an ADMIN_PASSWORD of at least 14 characters.');
  }
  if (!env.mongodbUri) {
    throw new Error('MONGODB_URI is required.');
  }

  const connection = await connectMongo(env.mongodbUri);
  if (!connection.connected) {
    throw new Error('Could not connect to MongoDB Atlas.');
  }
  await initializeMongoData();

  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, env.bcryptSaltRounds);
  const admin = await withMongoTransaction(async (session) => {
    if (await CatalogMember.exists({ role: 'admin' }).session(session)) {
      throw new Error('An administrator already exists. This bootstrap can only create the first administrator.');
    }
    await Counter.create([{ _id: 'first-admin-bootstrap', sequence: 1 }], { session });
    const libraryId = await nextLibraryId('members', session);
    const [created] = await CatalogMember.create([{
      libraryId,
      name: ADMIN_NAME,
      email: ADMIN_EMAIL,
      membershipNumber: `ADM-${String(libraryId).padStart(6, '0')}`,
      passwordHash,
      role: 'admin',
      status: 'active',
    }], { session });
    return created;
  });

  console.log(`Created the first administrator account: ${admin.email}`);
}

createFirstAdmin()
  .catch((error) => {
    console.error(`[Admin bootstrap failed] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(disconnectMongo);
