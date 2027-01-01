'use strict';

/**
 * Owner: Ganugula Ayyappa
 */
const { z } = require('zod');
const { isValidIsbn, normalizeIsbn } = require('../utils/isbn');

const isbnField = z
  .string()
  .trim()
  .transform(normalizeIsbn)
  .refine(isValidIsbn, 'Must be a valid ISBN-10 or ISBN-13 checksum');

const createBookSchema = z.object({
  isbn: isbnField,
  title: z.string().trim().min(1, 'Title is required').max(200),
  author: z.string().trim().min(2, 'Author is required').max(150),
  genre: z.string().trim().min(2, 'Genre is required').max(80),
  publication_year: z.coerce.number().int().min(1450).max(2100),
  publisher: z.string().trim().max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  pages: z.coerce.number().int().min(1).max(20000).optional(),
  language: z.string().trim().max(40).optional(),
  format: z.enum(['hardcover', 'paperback', 'ebook', 'reference']).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  initial_copies: z.coerce.number().int().min(0).max(50).default(0),
  shelf_location: z.string().trim().min(1).max(40).default('GEN-A1'),
});

const updateBookSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    author: z.string().trim().min(2).max(150).optional(),
    genre: z.string().trim().min(2).max(80).optional(),
    publication_year: z.coerce.number().int().min(1450).max(2100).optional(),
    publisher: z.string().trim().max(120).optional(),
    description: z.string().trim().max(2000).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

const listBooksQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  genre: z.string().trim().max(120).optional(),
  availability: z.enum(['available', 'unavailable', 'all']).default('all'),
  yearFrom: z.coerce.number().int().min(1450).max(2100).optional(),
  yearTo: z.coerce.number().int().min(1450).max(2100).optional(),
  sortBy: z.enum(['year', 'popularity', 'title', 'createdAt']).default('popularity'),
  order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

module.exports = { createBookSchema, updateBookSchema, listBooksQuerySchema };
