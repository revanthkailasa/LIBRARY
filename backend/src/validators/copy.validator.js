'use strict';

/**
 * Owner: Ganugula Ayyappa
 */
const { z } = require('zod');

const idParamSchema = z.object({
  id: z.coerce.number().int().positive('Copy id must be a positive integer'),
});

const createCopySchema = z.object({
  book_id: z.coerce.number().int().positive('book_id must be a positive integer'),
  barcode: z.string().trim().min(3).max(40),
  condition: z.enum(['new', 'good', 'fair', 'damaged']).default('good'),
  status: z.enum(['available', 'loaned', 'reserved', 'maintenance', 'lost']).default('available'),
  shelf_location: z.string().trim().min(1).max(40),
});

const updateCopySchema = z
  .object({
    condition: z.enum(['new', 'good', 'fair', 'damaged']).optional(),
    status: z.enum(['available', 'loaned', 'reserved', 'maintenance', 'lost']).optional(),
    shelf_location: z.string().trim().min(1).max(40).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

const listCopiesQuerySchema = z.object({
  book_id: z.coerce.number().int().positive().optional(),
  status: z.enum(['available', 'loaned', 'reserved', 'maintenance', 'lost']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

module.exports = { idParamSchema, createCopySchema, updateCopySchema, listCopiesQuerySchema };
