'use strict';

/**
 * Owner: Kailasa Revanth
 * Central Express error handler: normalizes known errors, logs asynchronously to file,
 * and sends a uniform JSON error envelope without leaking stack traces in production.
 */
const { env } = require('../config/env');
const { sendError } = require('../utils/response');
const { logError } = require('../utils/logger');

async function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  let statusCode = err.statusCode || 500;
  let code = err.code || 'INTERNAL_ERROR';
  let message = err.message || 'An unexpected server error occurred.';
  let details = err.details || undefined;

  // Express malformed JSON body
  if (err.type === 'entity.parse.failed') {
    statusCode = 400;
    code = 'INVALID_JSON';
    message = 'Request body contains malformed JSON.';
  }

  // Multer file upload errors
  if (err.name === 'MulterError') {
    statusCode = 400;
    code = err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR';
    message = err.message;
  }

  // Mongoose validation error
  if (err.name === 'ValidationError' && err.errors) {
    statusCode = 400;
    code = 'MONGOOSE_VALIDATION_ERROR';
    message = 'MongoDB document validation failed.';
    details = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
  }

  // Mongoose invalid ObjectId
  if (err.name === 'CastError') {
    statusCode = 400;
    code = 'INVALID_ID';
    message = `Invalid value '${err.value}' for field '${err.path}'.`;
  }

  // MongoDB duplicate key
  if (err.code === 11000) {
    statusCode = 409;
    code = 'DUPLICATE_KEY';
    const fields = Object.keys(err.keyPattern || {});
    message = `A record with that ${fields.join(', ') || 'unique field'} already exists.`;
  }

  // SQLite constraint errors
  if (typeof err.message === 'string' && err.message.includes('UNIQUE constraint failed')) {
    statusCode = 409;
    code = 'DUPLICATE_RECORD';
    message = 'A record with the same unique identifier already exists.';
  } else if (typeof err.message === 'string' && err.message.includes('FOREIGN KEY constraint failed')) {
    statusCode = 409;
    code = 'FOREIGN_KEY_VIOLATION';
    message = 'Operation violates a relational foreign key constraint.';
  } else if (typeof err.message === 'string' && err.message.includes('CHECK constraint failed')) {
    statusCode = 400;
    code = 'CHECK_CONSTRAINT_VIOLATION';
    message = 'One or more values violate database constraints.';
  }

  // Log every error asynchronously to logs/error.log
  const normalizedErr = Object.assign(new Error(message), {
    statusCode,
    code,
    stack: err.stack,
  });
  await logError(normalizedErr, req);

  if (statusCode >= 500 && env.nodeEnv === 'production') {
    message = 'Internal server error.';
    details = undefined;
  }

  return sendError(res, { statusCode, message, code, details });
}

module.exports = errorHandler;
