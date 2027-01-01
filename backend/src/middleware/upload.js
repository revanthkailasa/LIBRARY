'use strict';

/**
 * Owner: Ganugula Ayyappa
 * Disk-backed multer upload middleware so large CSVs are never buffered into memory.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');
const { env } = require('../config/env');
const AppError = require('../utils/AppError');

fs.mkdirSync(env.uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, env.uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const ext = path.extname(file.originalname || '.csv').toLowerCase() || '.csv';
    cb(null, `books-import-${uniqueSuffix}${ext}`);
  },
});

const fileFilter = (req, file, cb) => {
  const allowedMimes = ['text/csv', 'application/vnd.ms-excel', 'text/plain'];
  const isCsvExt = (file.originalname || '').toLowerCase().endsWith('.csv');
  if (allowedMimes.includes(file.mimetype) || isCsvExt) {
    return cb(null, true);
  }
  return cb(new AppError('Only CSV files (.csv) are accepted for catalogue import.', 400, 'INVALID_FILE_TYPE'));
};

const csvUpload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB streamed directly to disk
    files: 1,
  },
});

module.exports = { csvUpload };
