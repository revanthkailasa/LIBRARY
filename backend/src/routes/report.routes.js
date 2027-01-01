'use strict';

/**
 * Owner: Gampa Sai Pratheek
 */
const express = require('express');
const asyncHandler = require('../utils/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { authorize } = require('../middleware/rbac');
const reportController = require('../controllers/report.controller');

const router = express.Router();

router.use(authenticate, authorize('admin', 'librarian'));

router.get('/circulation', asyncHandler(reportController.getCirculationReport));
router.post('/overdue-export', asyncHandler(reportController.createOverdueExportJob));
router.get('/exports', asyncHandler(reportController.listExportFiles));

module.exports = router;
