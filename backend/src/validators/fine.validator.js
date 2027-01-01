'use strict';

/**
 * Owner: Kailasa Revanth
 */
const { z } = require('zod');

const idParamSchema = z.object({
  id: z.coerce.number().int().positive('Fine id must be a positive integer'),
});

const createFineSchema = z.object({
  loan_id: z.coerce.number().int().positive('loan_id must be a positive integer'),
  amount: z.coerce.number().positive('amount must be greater than 0').max(10000),
  reason: z.string().trim().min(3).max(250),
});

const updateFineSchema = z.object({
  status: z.enum(['paid', 'waived']),
  reason: z.string().trim().min(3).max(250).optional(),
});

const listFinesQuerySchema = z.object({
  status: z.enum(['unpaid', 'paid', 'waived']).optional(),
  member_id: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

module.exports = { idParamSchema, createFineSchema, updateFineSchema, listFinesQuerySchema };
