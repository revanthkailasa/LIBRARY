'use strict';

/**
 * Owner: Gampa Sai Pratheek
 */
const { z } = require('zod');

const idParamSchema = z.object({
  id: z.coerce.number().int().positive('Loan id must be a positive integer'),
});

const issueLoanSchema = z.object({
  copy_id: z.coerce.number().int().positive('copy_id must be a positive integer'),
  member_id: z.coerce.number().int().positive('member_id must be a positive integer'),
  loan_days: z.coerce.number().int().min(1).max(60).optional(),
});

const renewLoanSchema = z.object({
  extra_days: z.coerce.number().int().min(1).max(30).default(7),
});

const listLoansQuerySchema = z.object({
  status: z.enum(['active', 'returned', 'overdue']).optional(),
  member_id: z.coerce.number().int().positive().optional(),
  book_id: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

module.exports = { idParamSchema, issueLoanSchema, renewLoanSchema, listLoansQuerySchema };
