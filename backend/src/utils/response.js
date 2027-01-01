'use strict';

/**
 * Uniform JSON response helpers used across every endpoint.
 */
function sendSuccess(res, { statusCode = 200, message = 'OK', data = null, meta = undefined } = {}) {
  const payload = {
    success: true,
    message,
    data,
  };
  if (meta !== undefined) {
    payload.meta = meta;
  }
  return res.status(statusCode).json(payload);
}

function sendError(res, { statusCode = 500, message = 'Internal server error', code = 'INTERNAL_ERROR', details = undefined } = {}) {
  const error = { code };
  if (details !== undefined && details !== null) {
    error.details = details;
  }
  return res.status(statusCode).json({
    success: false,
    message,
    error,
  });
}

module.exports = { sendSuccess, sendError };
