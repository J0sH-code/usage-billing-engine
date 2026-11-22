/**
 * Usage request validators (MET-001, MET-006). Pure functions: no I/O, no
 * req/res, no database access.
 */

const TOKEN_FIELDS = ['cached_input', 'input', 'output', 'reasoning'];
const MAX_TOKENS_PER_CATEGORY = 100_000_000;
const MAX_QUANTITY = 1000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Idempotency-Key: 8–255 printable ASCII characters (contracts).
 */
function validateIdempotencyKey(value) {
  if (value === undefined || value === null || value === '') {
    return { ok: false, errors: [{ field: 'Idempotency-Key', issue: 'missing' }] };
  }
  if (typeof value !== 'string' || value.length < 8 || value.length > 255 || !/^[\x20-\x7E]+$/.test(value)) {
    return { ok: false, errors: [{ field: 'Idempotency-Key', issue: 'out_of_range' }] };
  }
  return { ok: true, value };
}

/**
 * Validate a parsed POST /v1/usage body.
 */
function validateUsageBody(body) {
  const errors = [];

  if (!isPlainObject(body)) {
    return { ok: false, errors: [{ field: 'body', issue: 'invalid_type' }] };
  }

  const { type, quantity, tokens } = body;

  if (type !== 'api_call' && type !== 'ai_tokens') {
    errors.push({
      field: 'type',
      issue: 'invalid_type',
      message: 'type must be "api_call" or "ai_tokens"'
    });
    for (const key of Object.keys(body)) {
      if (key !== 'type') {
        errors.push({ field: key, issue: 'unexpected_field' });
      }
    }
    return { ok: false, errors };
  }

  const allowed = type === 'api_call' ? ['type', 'quantity'] : ['type', 'tokens'];
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) {
      errors.push({ field: key, issue: 'unexpected_field' });
    }
  }

  if (type === 'api_call') {
    if (quantity === undefined || quantity === null) {
      errors.push({ field: 'quantity', issue: 'missing' });
    } else if (
      typeof quantity !== 'number' ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_QUANTITY
    ) {
      errors.push({ field: 'quantity', issue: 'out_of_range', max: MAX_QUANTITY, min: 1 });
    }
  }

  if (type === 'ai_tokens') {
    if (!isPlainObject(tokens)) {
      errors.push({ field: 'tokens', issue: 'invalid_type' });
    } else {
      for (const key of Object.keys(tokens)) {
        if (!TOKEN_FIELDS.includes(key)) {
          errors.push({ field: `tokens.${key}`, issue: 'unexpected_field' });
        }
      }

      let hasNonZero = false;
      for (const field of TOKEN_FIELDS) {
        const value = tokens[field];
        if (value === undefined || value === null) {
          errors.push({ field: `tokens.${field}`, issue: 'missing' });
        } else if (
          typeof value !== 'number' ||
          !Number.isSafeInteger(value) ||
          value < 0 ||
          value > MAX_TOKENS_PER_CATEGORY
        ) {
          errors.push({
            field: `tokens.${field}`,
            issue: 'out_of_range',
            min: 0,
            max: MAX_TOKENS_PER_CATEGORY
          });
        } else {
          hasNonZero = hasNonZero || value > 0;
        }
      }

      if (!hasNonZero && errors.length === 0) {
        errors.push({ field: 'tokens', issue: 'all_zero' });
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

module.exports = {
  TOKEN_FIELDS,
  MAX_QUANTITY,
  MAX_TOKENS_PER_CATEGORY,
  validateIdempotencyKey,
  validateUsageBody
};
