'use strict';

const fsp = require('node:fs/promises');
const { env, validateEnv } = require('./config/env');
const { initSqlite, closeSqlite } = require('./db/sqlite');
const { connectMongo, disconnectMongo } = require('./db/mongo');
const { ensureLogDir, logInfo, logError } = require('./utils/logger');
const { createApp } = require('./app');

async function startServer() {
  validateEnv();

  await Promise.all([
    ensureLogDir(),
    fsp.mkdir(env.uploadDir, { recursive: true }),
    fsp.mkdir(env.exportDir, { recursive: true }),
  ]);

  initSqlite();
  console.log(`[SQLite] Connected: ${env.sqliteDbPath}`);

  const mongoResult = await connectMongo(env.mongodbUri);
  if (mongoResult.connected) {
    console.log('[MongoDB] Connected');
  } else {
    console.warn(`[MongoDB] Not connected (${mongoResult.reason}). SQLite endpoints work; MongoDB query endpoints will return 503 until MongoDB is reachable.`);
  }

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`[Server] Campus Library API listening on http://localhost:${env.port}`);
    logInfo('Server started', { port: env.port, mongodbConnected: mongoResult.connected });
  });

  const shutdown = async (signal) => {
    console.log(`\n[Server] Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      closeSqlite();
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
