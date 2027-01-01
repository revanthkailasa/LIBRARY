'use strict';

const path = require('node:path');
const dotenv = require('dotenv');

const PROJECT_ROOT = path.resolve(__dirname, '../../..');
dotenv.config({ path: path.resolve(PROJECT_ROOT, '.env') });

const toPositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const toPositiveNumber = (value, fallback) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const env = {
  projectRoot: PROJECT_ROOT,
  port: toPositiveInt(process.env.PORT, 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || '',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1h',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || '',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  bcryptSaltRounds: toPositiveInt(process.env.BCRYPT_SALT_ROUNDS, 10),
  sqliteDbPath: path.resolve(PROJECT_ROOT, process.env.SQLITE_DB_PATH || './database/library.db'),
  mongodbUri: process.env.MONGODB_URI || '',
  defaultLoanDays: toPositiveInt(process.env.DEFAULT_LOAN_DAYS, 14),
  reservationHoldDays: toPositiveInt(process.env.RESERVATION_HOLD_DAYS, 3),
  fineRatePerDay: toPositiveNumber(process.env.FINE_RATE_PER_DAY, 5),
  maxActiveLoans: toPositiveInt(process.env.MAX_ACTIVE_LOANS, 5),
  logDir: path.resolve(PROJECT_ROOT, process.env.LOG_DIR || './logs'),
  uploadDir: path.resolve(PROJECT_ROOT, process.env.UPLOAD_DIR || './uploads'),
  exportDir: path.resolve(PROJECT_ROOT, process.env.EXPORT_DIR || './exports'),
};

function validateEnv() {
  const missing = [];
  if (!env.jwtSecret || env.jwtSecret.length < 16) {
    missing.push('JWT_SECRET (minimum 16 characters)');
  }
  if (!env.jwtRefreshSecret || env.jwtRefreshSecret.length < 16) {
    missing.push('JWT_REFRESH_SECRET (minimum 16 characters)');
  }
  if (missing.length > 0 && env.nodeEnv !== 'test') {
    throw new Error(`Missing or weak environment variables: ${missing.join(', ')}`);
  }
}

module.exports = { env, validateEnv };
