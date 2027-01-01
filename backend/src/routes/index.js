'use strict';

const express = require('express');
const { sendSuccess } = require('../utils/response');

const authRoutes = require('./auth.routes');
const memberRoutes = require('./member.routes');
const bookRoutes = require('./book.routes');
const copyRoutes = require('./copy.routes');
const loanRoutes = require('./loan.routes');
const reservationRoutes = require('./reservation.routes');
const fineRoutes = require('./fine.routes');
const reportRoutes = require('./report.routes');

const router = express.Router();

router.get('/', (req, res) => {
  return sendSuccess(res, {
    message: 'LG 1 - Campus Library Circulation System API is running.',
    data: {
      version: '1.0.0',
      resources: ['/auth', '/books', '/copies', '/members', '/loans', '/reservations', '/fines', '/reports'],
      health: '/health',
    },
  });
});

router.get('/health', (req, res) => {
  return sendSuccess(res, {
    message: 'Health check completed.',
    data: {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
    },
  });
});

router.use('/auth', authRoutes);
router.use('/members', memberRoutes);
router.use('/books', bookRoutes);
router.use('/copies', copyRoutes);
router.use('/loans', loanRoutes);
router.use('/reservations', reservationRoutes);
router.use('/fines', fineRoutes);
router.use('/reports', reportRoutes);

module.exports = router;
