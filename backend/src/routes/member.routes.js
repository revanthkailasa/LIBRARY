'use strict';

/**
 * Owner: Gurrampally Ganesh
 */
const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { authorize, authorizeSelfOrRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const {
  idParamSchema,
  createMemberSchema,
  updateMemberSchema,
  listMembersQuerySchema,
} = require('../validators/member.validator');
const memberController = require('../controllers/member.controller');

const router = express.Router();

router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'librarian'),
  validate(listMembersQuerySchema, 'query'),
  asyncHandler(memberController.listMembers),
);

router.get(
  '/:id',
  validate(idParamSchema, 'params'),
  authorize('admin', 'librarian', 'member'),
  authorizeSelfOrRoles('id', ['admin', 'librarian']),
  asyncHandler(memberController.getMemberById),
);

router.get(
  '/:id/summary',
  validate(idParamSchema, 'params'),
  authorize('admin', 'librarian', 'member'),
  authorizeSelfOrRoles('id', ['admin', 'librarian']),
  asyncHandler(memberController.getMemberSummary),
);

router.post(
  '/',
  authorize('admin'),
  validate(createMemberSchema),
  asyncHandler(memberController.createMember),
);

router.patch(
  '/:id',
  validate(idParamSchema, 'params'),
  authorize('admin', 'librarian', 'member'),
  authorizeSelfOrRoles('id', ['admin', 'librarian']),
  validate(updateMemberSchema),
  asyncHandler(memberController.updateMember),
);

router.delete(
  '/:id',
  validate(idParamSchema, 'params'),
  authorize('admin'),
  asyncHandler(memberController.deleteMember),
);

module.exports = router;
