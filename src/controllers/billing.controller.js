/**
 * Billing checkout controller (BILL-001, BILL-002, BILL-009, BILL-010).
 * No SQL, no business rules (PLAT-001).
 */

const env = require('../config/env');
const billingService = require('../services/billing.service');
const { validateCheckoutBody } = require('../validators/billing');
const { sendError } = require('../lib/responses');

async function postCheckout(req, res) {
  const check = validateCheckoutBody(req.body, { isProduction: env.isProduction });
  if (!check.ok) {
    return sendError(res, check.status, check.code, check.message, check.errors, req);
  }

  const result = await billingService.createCheckoutSession({
    tenant: req.context.tenant,
    planCode: check.value.planCode,
    successUrl: check.value.successUrl,
    cancelUrl: check.value.cancelUrl
  });

  if (!result.ok) {
    return sendError(res, result.status, result.code, result.message, result.details, req);
  }

  return res.status(result.status).json(result.body);
}

module.exports = { postCheckout };
