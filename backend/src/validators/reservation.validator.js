'use strict';

/**
 * Owner: Kailasa Revanth
 */
const { z } = require('zod');

const idParamSchema = z.object({
  id: z.coerce.number().int().positive('Reservation id must be a positive integer'),
});

const createReservationSchema = z.object({
  book_id: z.coerce.number().int().positive('book_id must be a positive integer'),
  member_id: z.coerce.number().int().positive().optional(),
  notes: z.string().trim().max(300).optional(),
});

const updateReservationSchema = z.object({
  status: z.enum(['pending', 'fulfilled', 'cancelled', 'expired']),
  notes: z.string().trim().max(300).optional(),
});

const listReservationsQuerySchema = z.object({
  status: z.enum(['pending', 'fulfilled', 'cancelled', 'expired']).optional(),
  book_id: z.coerce.number().int().positive().optional(),
  member_id: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

module.exports = {
  idParamSchema,
  createReservationSchema,
  updateReservationSchema,
  listReservationsQuerySchema,
};
