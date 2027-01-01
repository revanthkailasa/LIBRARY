'use strict';

/**
 * Owner: Gampa Sai Pratheek
 */
const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { authorize } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const {
  idParamSchema,
  issueLoanSchema,
  renewLoanSchema,
  listLoansQuerySchema,
} = require('../validators/loan.validator');
const loanController = require('../controllers/loan.controller');

const router = express.Router();

router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'librarian', 'member'),
  validate(listLoansQuerySchema, 'query'),
  asyncHandler(loanController.listLoans),
);

router.get(
  '/overdue',
  authorize('admin', 'librarian'),
  asyncHandler(loanController.listOverdueLoans),
);

router.get(
  '/export/overdue',
  authorize('admin', 'librarian'),
  asyncHandler(loanController.exportOverdueLoansCsv),
);

router.get(
  '/export/overdue/stream',
  authorize('admin', 'librarian'),
  asyncHandler(loanController.streamOverdueLoansInline),
);

router.get(
  '/catalog/populated',
  authorize('admin', 'librarian'),
  asyncHandler(loanController.listMongoLoans),
);

router.get(
  '/:id',
  authorize('admin', 'librarian', 'member'),
  validate(idParamSchema, 'params'),
  asyncHandler(loanController.getLoanById),
);

router.post(
  '/',
  authorize('admin', 'librarian'),
  validate(issueLoanSchema),
  asyncHandler(loanController.issueLoan),
);

router.patch(
  '/:id/renew',
  authorize('admin', 'librarian'),
  validate(idParamSchema, 'params'),
  validate(renewLoanSchema),
  asyncHandler(loanController.renewLoan),
);

router.patch(
  '/:id/return',
  authorize('admin', 'librarian'),
  validate(idParamSchema, 'params'),
  asyncHandler(loanController.returnLoan),
);

module.exports = router;
