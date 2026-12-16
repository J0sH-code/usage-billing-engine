/**
 * Billing checkout request validator (BILL-001, BILL-009).
 * Pure functions: no I/O, no req/res, no database access.
 */

const ALLOWED_FIELDS = new Set(['planCode', 'successUrl', 'cancelUrl']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateRedirectUrl(value, field, { isProduction = false } = {}) {
  if (typeof value !== 'string' || value.trim() === '') {
    return { ok: false, error: { field, issue: 'missing_or_invalid_url' } };
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch (_) {
    return { ok: false, error: { field, issue: 'invalid_url' } };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: { field, issue: 'invalid_scheme' } };
  }

  if (!isProduction && !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, error: { field, issue: 'non_loopback_redirect' } };
  }

  return { ok: true, value: parsed.toString() };
}

/**
 * Validate POST /v1/billing/checkout body.
 * Returns { ok: true, value } or { ok: false, status, code, message, errors }.
 */
function validateCheckoutBody(body, { isProduction = false } = {}) {
  if (!isPlainObject(body)) {
    return {
      ok: false,
      status: 422,
      code: 'validation_failed',
      message: 'Invalid request body.',
      errors: [{ field: 'body', issue: 'invalid_type' }]
    };
  }

  const shapeErrors = [];
  for (const key of Object.keys(body)) {
    if (!ALLOWED_FIELDS.has(key)) {
      shapeErrors.push({ field: key, issue: 'unexpected_field' });
    }
  }

  if (typeof body.planCode !== 'string' || body.planCode.trim() === '') {
    shapeErrors.push({ field: 'planCode', issue: 'missing_or_invalid' });
  }

  if (shapeErrors.length > 0) {
    return {
      ok: false,
      status: 422,
      code: 'validation_failed',
      message: 'Invalid request body.',
      errors: shapeErrors
    };
  }

  const redirectErrors = [];
  const successCheck = validateRedirectUrl(body.successUrl, 'successUrl', { isProduction });
  if (!successCheck.ok) redirectErrors.push(successCheck.error);

  const cancelCheck = validateRedirectUrl(body.cancelUrl, 'cancelUrl', { isProduction });
  if (!cancelCheck.ok) redirectErrors.push(cancelCheck.error);

  if (redirectErrors.length > 0) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_redirect_url',
      message: isProduction
        ? 'Redirect URLs must be absolute http(s) URLs.'
        : 'Redirect URLs must be absolute http(s) loopback URLs outside production.',
      errors: redirectErrors
    };
  }

  return {
    ok: true,
    value: {
      planCode: body.planCode.trim(),
      successUrl: successCheck.value,
      cancelUrl: cancelCheck.value
    }
  };
}

module.exports = {
  validateRedirectUrl,
  validateCheckoutBody
};
