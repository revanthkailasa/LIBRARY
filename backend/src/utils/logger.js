'use strict';

/**
 * Owner: Kailasa Revanth
 * Asynchronous file logger using fs/promises (zero synchronous fs calls in request handlers).
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { env } = require('../config/env');

let dirReadyPromise = null;

async function ensureLogDir() {
  if (!dirReadyPromise) {
    dirReadyPromise = fs.mkdir(env.logDir, { recursive: true }).catch((err) => {
      dirReadyPromise = null;
      throw err;
    });
  }
  return dirReadyPromise;
}

async function appendLog(fileName, entry) {
  try {
    await ensureLogDir();
    const line = `${JSON.stringify({ timestamp: new Date().toISOString(), ...entry })}\n`;
    await fs.appendFile(path.join(env.logDir, fileName), line, 'utf8');
  } catch (err) {
    // Last-resort stderr fallback so logging failures never crash request handling.
    console.error('Failed to write log file:', err.message);
  }
}

async function logError(err, req = null) {
  await appendLog('error.log', {
    level: 'ERROR',
    code: err.code || 'INTERNAL_ERROR',
    statusCode: err.statusCode || 500,
    message: err.message,
    method: req ? req.method : undefined,
    url: req ? req.originalUrl : undefined,
    userId: req && req.user ? req.user.id : undefined,
    role: req && req.user ? req.user.role : undefined,
    stack: err.stack,
  });
}

async function logInfo(message, meta = {}) {
  await appendLog('app.log', {
    level: 'INFO',
    message,
    ...meta,
  });
}

module.exports = { ensureLogDir, logError, logInfo };
