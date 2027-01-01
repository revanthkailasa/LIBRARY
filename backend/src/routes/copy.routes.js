'use strict';

/**
 * Owner: Ganugula Ayyappa
 */
const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { authorize } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const {
  idParamSchema,
  createCopySchema,
  updateCopySchema,
  listCopiesQuerySchema,
} = require('../validators/copy.validator');
const copyController = require('../controllers/copy.controller');

const router = express.Router();

router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'librarian', 'member'),
  validate(listCopiesQuerySchema, 'query'),
  asyncHandler(copyController.listCopies),
);

router.get(
  '/:id',
  authorize('admin', 'librarian', 'member'),
  validate(idParamSchema, 'params'),
  asyncHandler(copyController.getCopyById),
);

router.post(
  '/',
  authorize('admin', 'librarian'),
  validate(createCopySchema),
  asyncHandler(copyController.createCopy),
);

router.patch(
  '/:id',
  authorize('admin', 'librarian'),
  validate(idParamSchema, 'params'),
  validate(updateCopySchema),
  asyncHandler(copyController.updateCopy),
);

router.delete(
  '/:id',
  authorize('admin', 'librarian'),
  validate(idParamSchema, 'params'),
  asyncHandler(copyController.deleteCopy),
);

module.exports = router;
