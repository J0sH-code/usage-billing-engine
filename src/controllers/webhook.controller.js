/**
 * Stripe webhook controller (BILL-003 … BILL-007, BILL-010).
 * Reads the raw Buffer body and Stripe-Signature header; no SQL (PLAT-001).
 */

const stripeEventsService = require('../services/stripe-events.service');
const { sendError } = require('../lib/responses');

async function postStripeWebhook(req, res) {
  const result = await stripeEventsService.processWebhook({
    rawBody: req.body,
    signature: req.get('Stripe-Signature')
  });

  if (!result.ok) {
    return sendError(res, result.status, result.code, result.message, result.details, req);
  }

  return res.status(result.status).json(result.body);
}

module.exports = { postStripeWebhook };
