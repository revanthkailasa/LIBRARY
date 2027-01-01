'use strict';

/**
 * Owner: Gurrampally Ganesh
 * JWT authentication middleware with explicit expiry and signature error handling.
 */
const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const CatalogMember = require('../models/Member');
const { memberToApi } = require('../utils/mongoSerialize');
const AppError = require('../utils/AppError');

async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const [scheme, token] = authHeader.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return next(
      new AppError('Authentication required. Provide a Bearer token in the Authorization header.', 401, 'AUTH_REQUIRED'),
    );
  }

  try {
    const decoded = jwt.verify(token, env.jwtSecret);
    const memberDoc = await CatalogMember.findOne({ libraryId: Number(decoded.sub) });

    if (!memberDoc) {
      return next(new AppError('Account associated with this token no longer exists.', 401, 'USER_NOT_FOUND'));
    }

    if (memberDoc.status !== 'active') {
      return next(new AppError(`Account is ${memberDoc.status}. Contact library administration.`, 403, 'ACCOUNT_INACTIVE'));
    }

    req.user = memberToApi(memberDoc);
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
