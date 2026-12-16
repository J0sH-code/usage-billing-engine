/**
 * Usage controller (MET-001 … MET-010, USG-001 … USG-008).
 *
 * Parses HTTP input, delegates to one service, and formats the response.
 * Contains no SQL and no business rules (PLAT-001).
 */

const metering = require('../services/metering');
const usageReporting = require('../services/usage-reporting');
const { validateIdempotencyKey, validateUsageBody } = require('../validators/usage');
const { sendError } = require('../lib/responses');
const { stableStringify } = require('../lib/stable-json');

async function postUsage(req, res) {
  const idempotencyKey = req.get('Idempotency-Key');
  const keyCheck = validateIdempotencyKey(idempotencyKey);
  if (!keyCheck.ok) {
    return sendError(
      res,
      400,
      'invalid_idempotency_key',
      'Idempotency-Key header must be 8–255 printable ASCII characters.',
      keyCheck.errors,
      req
    );
  }

  const bodyCheck = validateUsageBody(req.body);
  if (!bodyCheck.ok) {
    return sendError(res, 422, 'validation_failed', 'Invalid request body.', bodyCheck.errors, req);
  }

  const result = await metering.recordUsage({
    tenantId: req.context.tenant.id,
    type: req.body.type,
    quantity: req.body.quantity,
    tokens: req.body.tokens,
    idempotencyKey
  });

  if (!result.ok) {
    const headers = result.retryAfter ? { 'Retry-After': String(result.retryAfter) } : {};
    return sendError(res, result.status, result.code, result.message, result.details, req, headers);
  }

  if (result.replayed) {
    res.setHeader('Idempotency-Replayed', 'true');
  }

  // Serialized deterministically so a replay matches the original bytes (MET-003).
  return res.status(result.status).type('application/json').send(stableStringify(result.body));
}

async function getUsage(req, res) {
  const result = await usageReporting.getUsage({ tenantId: req.context.tenant.id });

  if (!result.ok) {
    return sendError(res, result.status, result.code, result.message, result.details, req);
  }

  return res.status(200).type('application/json').send(stableStringify(result.body));
}

module.exports = { postUsage, getUsage };
