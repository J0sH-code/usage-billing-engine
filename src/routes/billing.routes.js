const express = require('express');

const tenantMiddleware = require('../middleware/tenant');
const billingController = require('../controllers/billing.controller');
const { asyncHandler } = require('../lib/responses');

const router = express.Router();

router.use(tenantMiddleware);
router.post('/checkout', asyncHandler(billingController.postCheckout));

module.exports = router;
