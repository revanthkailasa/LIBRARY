'use strict';

/**
 * Owner: Gurrampally Ganesh
 * JWT authentication middleware with explicit expiry and signature error handling.
 */
const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const { getDb } = require('../db/sqlite');
const AppError = require('../utils/AppError');

function authenticate(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const [scheme, token] = authHeader.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return next(
      new AppError('Authentication required. Provide a Bearer token in the Authorization header.', 401, 'AUTH_REQUIRED'),
    );
  }

  try {
    const decoded = jwt.verify(token, env.jwtSecret);
    const db = getDb();
    const member = db
      .prepare('SELECT id, name, email, role, membership_number, status FROM members WHERE id = ?')
      .get(decoded.sub);

    if (!member) {
      return next(new AppError('Account associated with this token no longer exists.', 401, 'USER_NOT_FOUND'));
    }

    if (member.status !== 'active') {
      return next(new AppError(`Account is ${member.status}. Contact library administration.`, 403, 'ACCOUNT_INACTIVE'));
    }

    req.user = member;
    return next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return next(new AppError('Your session token has expired. Please log in or refresh your token.', 401, 'TOKEN_EXPIRED'));
    }
    if (err.name === 'JsonWebTokenError') {
      return next(new AppError('Invalid authentication token.', 401, 'INVALID_TOKEN'));
    }
    return next(err);
  }
}

module.exports = { authenticate };
