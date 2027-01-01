'use strict';

const fsp = require('node:fs/promises');
const { env, validateEnv } = require('./config/env');
const { connectMongo, disconnectMongo } = require('./db/mongo');
const { initializeMongoData } = require('./db/mongoData');
const { ensureLogDir, logInfo, logError } = require('./utils/logger');
const { createApp } = require('./app');

async function startServer() {
  validateEnv();

  await Promise.all([
    ensureLogDir(),
    fsp.mkdir(env.uploadDir, { recursive: true }),
    fsp.mkdir(env.exportDir, { recursive: true }),
  ]);

  const mongoResult = await connectMongo(env.mongodbUri);
  if (!mongoResult.connected) {
    throw new Error(`MongoDB connection failed: ${mongoResult.reason}`);
  }
  await initializeMongoData();
  console.log('[MongoDB] Connected and collections initialized');

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`[Server] Campus Library API listening on http://localhost:${env.port}`);
    logInfo('Server started', { port: env.port, mongodbConnected: mongoResult.connected });
  });

  const shutdown = async (signal) => {
    console.log(`\n[Server] Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      await disconnectMongo();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logError(reason instanceof Error ? reason : new Error(String(reason)));
  });
}

startServer().catch(async (err) => {
  console.error('[Startup Failed]', err.message);
  await logError(err);
  process.exit(1);
});
