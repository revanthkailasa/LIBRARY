'use strict';

const fs = require('node:fs/promises');
const mongoose = require('mongoose');
const { env, validateEnv } = require('../backend/src/config/env');
const { createApp } = require('../backend/src/app');
const { connectMongo } = require('../backend/src/db/mongo');
const { initializeMongoData } = require('../backend/src/db/mongoData');
const { ensureLogDir } = require('../backend/src/utils/logger');

const app = createApp();
let databaseReady;

mongoose.connection.on('disconnected', () => {
  databaseReady = null;
});

async function ensureDatabase() {
  if (!databaseReady) {
    databaseReady = (async () => {
      validateEnv();
      if (!env.mongodbUri) {
        throw new Error('MONGODB_URI is required.');
      }
      await Promise.all([
        ensureLogDir(),
        fs.mkdir(env.uploadDir, { recursive: true }),
        fs.mkdir(env.exportDir, { recursive: true }),
      ]);
      const result = await connectMongo(env.mongodbUri);
      if (!result.connected) {
        throw new Error('MongoDB connection could not be established.');
      }
      await initializeMongoData();
    })().catch((error) => {
      databaseReady = null;
      throw error;
    });
  }
  return databaseReady;
}

module.exports = async function handler(req, res) {
  try {
    await ensureDatabase();
  } catch (error) {
    console.error('[Vercel API initialization failed]', error.message);
    return res.status(503).json({
      success: false,
      message: 'The API could not connect to its database. Check the Vercel environment variables and MongoDB Atlas network access.',
      error: { code: 'DATABASE_UNAVAILABLE' },
    });
  }

  req.url = req.url.replace(/^\/api(?=\/|$)/, '') || '/';
  return app(req, res);
};
