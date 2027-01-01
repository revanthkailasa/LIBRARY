'use strict';

/**
 * Owner: Kailasa Revanth
 */
const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { authorize } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const {
  idParamSchema,
  createReservationSchema,
  updateReservationSchema,
  listReservationsQuerySchema,
} = require('../validators/reservation.validator');
const reservationController = require('../controllers/reservation.controller');

const router = express.Router();

router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'librarian', 'member'),
  validate(listReservationsQuerySchema, 'query'),
  asyncHandler(reservationController.listReservations),
);

router.get(
  '/:id',
  authorize('admin', 'librarian', 'member'),
  validate(idParamSchema, 'params'),
  asyncHandler(reservationController.getReservationById),
);

router.post(
  '/',
  authorize('admin', 'librarian', 'member'),
  validate(createReservationSchema),
  asyncHandler(reservationController.createReservation),
);

router.patch(
  '/:id',
  authorize('admin', 'librarian', 'member'),
  validate(idParamSchema, 'params'),
  validate(updateReservationSchema),
  asyncHandler(reservationController.updateReservation),
);

router.delete(
  '/:id',
  authorize('admin', 'librarian', 'member'),
  validate(idParamSchema, 'params'),
  asyncHandler(reservationController.deleteReservation),
);

module.exports = router;
