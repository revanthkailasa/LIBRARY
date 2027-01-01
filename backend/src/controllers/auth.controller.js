'use strict';

/**
 * Owner: Gurrampally Ganesh
 * Authentication controller: bcrypt password hashing, JWT access + refresh tokens with expiry.
 */
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const { getDb } = require('../db/sqlite');
const { isMongoConnected } = require('../db/mongo');
const CatalogMember = require('../models/Member');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/response');

function signTokens(member) {
  const payload = { sub: member.id, role: member.role, email: member.email };
  const accessToken = jwt.sign(payload, env.jwtSecret, { expiresIn: env.jwtExpiresIn });
  const refreshToken = jwt.sign({ sub: member.id, type: 'refresh' }, env.jwtRefreshSecret, {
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
  const db = getDb();

  const existing = db.prepare('SELECT id FROM members WHERE email = ?').get(email);
  if (existing) {
    throw new AppError('An account with this email already exists.', 409, 'EMAIL_EXISTS');
  }

  const membershipNo = membership_number || generateMembershipNumber(role);
  const passwordHash = await bcrypt.hash(password, env.bcryptSaltRounds);

  const info = db
    .prepare(`
      INSERT INTO members (name, email, password_hash, role, membership_number, phone, status)
      VALUES (?, ?, ?, ?, ?, ?, 'active')
    `)
    .run(name, email, passwordHash, role, membershipNo, phone || null);

  const member = db
    .prepare('SELECT id, name, email, role, membership_number, phone, status, created_at FROM members WHERE id = ?')
    .get(Number(info.lastInsertRowid));

  if (isMongoConnected()) {
    await CatalogMember.findOneAndUpdate(
      { email: member.email },
      {
        $set: {
          sqliteMemberId: member.id,
          name: member.name,
          email: member.email,
          membershipNumber: member.membership_number,
          role: member.role,
          status: member.status,
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
  }

  const tokens = signTokens(member);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Member registered successfully.',
    data: { member, ...tokens },
  });
}

async function login(req, res) {
  const { email, password } = req.body;
  const db = getDb();

  const memberRow = db
    .prepare('SELECT id, name, email, password_hash, role, membership_number, phone, status FROM members WHERE email = ?')
    .get(email);

  if (!memberRow) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const isMatch = await bcrypt.compare(password, memberRow.password_hash);
  if (!isMatch) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  if (memberRow.status !== 'active') {
    throw new AppError(`Account is ${memberRow.status}. Contact library staff.`, 403, 'ACCOUNT_INACTIVE');
  }

  const { password_hash, ...member } = memberRow;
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

    const db = getDb();
    const member = db
      .prepare('SELECT id, name, email, role, membership_number, status FROM members WHERE id = ?')
      .get(decoded.sub);

    if (!member || member.status !== 'active') {
      throw new AppError('Account not found or inactive.', 401, 'USER_INACTIVE');
    }

    const tokens = signTokens(member);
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
  const db = getDb();
  const member = db
    .prepare('SELECT id, name, email, role, membership_number, phone, status, created_at FROM members WHERE id = ?')
    .get(req.user.id);

  return sendSuccess(res, {
    message: 'Authenticated member profile retrieved.',
    data: member,
  });
}

module.exports = { register, login, refresh, getMe };
