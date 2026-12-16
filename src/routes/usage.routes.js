const express = require('express');

const tenantMiddleware = require('../middleware/tenant');
const usageController = require('../controllers/usage.controller');
const { asyncHandler } = require('../lib/responses');

const router = express.Router();

router.use(tenantMiddleware);

router.post('/', asyncHandler(usageController.postUsage));
router.get('/', asyncHandler(usageController.getUsage));

module.exports = router;
