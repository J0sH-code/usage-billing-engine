const express = require('express');

const webhookController = require('../controllers/webhook.controller');
const { asyncHandler } = require('../lib/responses');

const router = express.Router();

// Raw body parser MUST stay before express.json() so Stripe signatures verify
// against exact wire bytes (BILL-003, ADR-0003).
router.post(
  '/stripe',
  express.raw({ type: 'application/json', limit: '1mb' }),
  asyncHandler(webhookController.postStripeWebhook)
);

module.exports = router;
