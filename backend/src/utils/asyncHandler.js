'use strict';

/**
 * Owner: Kailasa Revanth
 * Wraps async Express route handlers so rejected promises reach central errorHandler.
 */
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = asyncHandler;
