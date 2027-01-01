'use strict';

/**
 * Owner: Gurrampally Ganesh
 * Authentication controller: bcrypt password hashing, JWT access + refresh tokens with expiry.
 */
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const CatalogMember = require('../models/Member');
const { nextLibraryId, withMongoTransaction, isDuplicateKey } = require('../db/mongoData');
const { memberToApi } = require('../utils/mongoSerialize');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

function signTokens(member) {
  const payload = { sub: String(member.id), role: member.role, email: member.email };
  const accessToken = jwt.sign(payload, env.jwtSecret, { expiresIn: env.jwtExpiresIn });
  const refreshToken = jwt.sign({ sub: String(member.id), type: 'refresh' }, env.jwtRefreshSecret, {
    expiresIn: env.jwtRefreshExpiresIn,
  });
  return { accessToken, refreshToken, expiresIn: env.jwtExpiresIn };
}

function generateMembershipNumber(role) {
  const prefix = role === 'visitor' ? 'VIS' : 'MEM';
  return `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function register(req, res) {
  const { name, email, password, role, phone, membership_number } = req.body;
  const membershipNo = membership_number || generateMembershipNumber(role);
  const passwordHash = await bcrypt.hash(password, env.bcryptSaltRounds);
  let created;
  try {
    created = await withMongoTransaction(async (session) => {
      const libraryId = await nextLibraryId('members', session);
      const [member] = await CatalogMember.create(
        [{
          libraryId,
          name,
          email,
          passwordHash,
          role,
          membershipNumber: membershipNo,
          phone: phone || null,
          status: 'active',
        }],
        { session },
      );
      return member;
    });
  } catch (err) {
    if (isDuplicateKey(err)) {
      throw new AppError('An account with this email or membership number already exists.', 409, 'EMAIL_EXISTS');
    }
    throw err;
  }

  const member = memberToApi(created);
  const tokens = signTokens(member);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Member registered successfully.',
    data: { member, ...tokens },
  });
}

async function login(req, res) {
  const { email, password } = req.body;
  const memberRow = await CatalogMember.findOne({ email }).select('+passwordHash');

  if (!memberRow) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const isMatch = await bcrypt.compare(password, memberRow.passwordHash);
  if (!isMatch) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  if (memberRow.status !== 'active') {
    throw new AppError(`Account is ${memberRow.status}. Contact library staff.`, 403, 'ACCOUNT_INACTIVE');
  }

  const member = memberToApi(memberRow);
  const tokens = signTokens(member);

  return sendSuccess(res, {
    message: 'Login successful.',
    data: { member, ...tokens },
  });
}

async function refresh(req, res) {
  const { refreshToken } = req.body;
  try {
    const decoded = jwt.verify(refreshToken, env.jwtRefreshSecret);
    if (decoded.type !== 'refresh') {
      throw new AppError('Invalid refresh token type.', 401, 'INVALID_TOKEN');
    }

    const memberDoc = await CatalogMember.findOne({ libraryId: Number(decoded.sub) });

    if (!memberDoc || memberDoc.status !== 'active') {
      throw new AppError('Account not found or inactive.', 401, 'USER_INACTIVE');
    }

    const tokens = signTokens(memberToApi(memberDoc));
    return sendSuccess(res, {
      message: 'Token refreshed successfully.',
      data: tokens,
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err.name === 'TokenExpiredError') {
      throw new AppError('Refresh token has expired. Please log in again.', 401, 'TOKEN_EXPIRED');
    }
    throw new AppError('Invalid refresh token.', 401, 'INVALID_TOKEN');
  }
}

async function getMe(req, res) {
  return sendSuccess(res, {
    message: 'Authenticated member profile retrieved.',
    data: req.user,
  });
}

module.exports = { register, login, refresh, getMe };
