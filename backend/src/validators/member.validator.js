'use strict';

/**
 * Owner: Gurrampally Ganesh
 */
const { z } = require('zod');

const idParamSchema = z.object({
  id: z.coerce.number().int().positive('Member id must be a positive integer'),
});

const createMemberSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(72),
  role: z.enum(['admin', 'librarian', 'member', 'visitor']).default('member'),
  phone: z.string().trim().min(7).max(20).optional(),
  membership_number: z.string().trim().min(3).max(30).optional(),
});

const updateMemberSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(7).max(20).optional(),
    role: z.enum(['admin', 'librarian', 'member', 'visitor']).optional(),
    status: z.enum(['active', 'suspended', 'inactive']).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

const listMembersQuerySchema = z.object({
  role: z.enum(['admin', 'librarian', 'member', 'visitor']).optional(),
  status: z.enum(['active', 'suspended', 'inactive']).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

module.exports = {
  idParamSchema,
  createMemberSchema,
  updateMemberSchema,
  listMembersQuerySchema,
};
