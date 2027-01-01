'use strict';

/**
 * Owner: Gurrampally Ganesh
 */
const { z } = require('zod');

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  email: z.string().trim().email('Must be a valid email address').toLowerCase(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(72, 'Password cannot exceed 72 characters')
    .regex(/[A-Z]/, 'Password must include at least one uppercase letter')
    .regex(/[0-9]/, 'Password must include at least one number'),
  role: z.enum(['member', 'visitor']).default('member'),
  phone: z.string().trim().min(7).max(20).optional(),
  membership_number: z.string().trim().min(3).max(30).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email('Must be a valid email address').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10, 'refreshToken is required'),
});

module.exports = { registerSchema, loginSchema, refreshSchema };
