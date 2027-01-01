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
  createFineSchema,
  updateFineSchema,
  listFinesQuerySchema,
} = require('../validators/fine.validator');
const fineController = require('../controllers/fine.controller');

const router = express.Router();

router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'librarian', 'member'),
  validate(listFinesQuerySchema, 'query'),
  asyncHandler(fineController.listFines),
);

router.get(
  '/:id',
  authorize('admin', 'librarian', 'member'),
  validate(idParamSchema, 'params'),
  asyncHandler(fineController.getFineById),
);

router.post(
  '/',
  authorize('admin', 'librarian'),
  validate(createFineSchema),
  asyncHandler(fineController.createFine),
);

router.patch(
  '/:id',
  authorize('admin', 'librarian'),
  validate(idParamSchema, 'params'),
  validate(updateFineSchema),
  asyncHandler(fineController.updateFineStatus),
);

module.exports = router;
