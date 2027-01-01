'use strict';

/**
 * Owner: Ganugula Ayyappa
 * Normalizes and validates ISBN-10 and ISBN-13 checksums.
 */
function normalizeIsbn(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return '';
  }
  return String(raw).replace(/[-\s]/g, '').toUpperCase();
}

function isValidIsbn10(isbn) {
  if (!/^\d{9}[\dX]$/.test(isbn)) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    const value = isbn[i] === 'X' ? 10 : Number(isbn[i]);
    sum += value * (10 - i);
  }
  return sum % 11 === 0;
}

function isValidIsbn13(isbn) {
  if (!/^\d{13}$/.test(isbn)) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const weight = i % 2 === 0 ? 1 : 3;
    sum += Number(isbn[i]) * weight;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return checkDigit === Number(isbn[12]);
}

function isValidIsbn(raw) {
  const clean = normalizeIsbn(raw);
  if (clean.length === 10) return isValidIsbn10(clean);
  if (clean.length === 13) return isValidIsbn13(clean);
  return false;
}

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = { normalizeIsbn, isValidIsbn10, isValidIsbn13, isValidIsbn, escapeRegex };
