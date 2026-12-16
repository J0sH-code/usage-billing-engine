/**
 * Pricing module - pinned rates and money math.
 *
 * All money is integer micro-dollars (1 USD = 1_000_000 µ$).
 * No floats, no cents, no strings in arithmetic.
 * Uses BigInt for half-up division.
 *
 * Rates are versioned and frozen: pricing_version = "2026-11-v1".
 * Rates live only in this module - no hard-coded literals in services or SQL.
 */

const CANONICAL = Object.freeze({
  calls: 1000n,
  tokens: 1000000n
});

const RATES = Object.freeze({
  api_call: 200_000n,
  token_input: 1_250_000n,
  token_cached_input: 312_500n,
  token_output: 10_000_000n,
  token_reasoning: 10_000_000n
});

const PRICING_VERSION = '2026-11-v1';

/**
 * Half-up division using BigInt.
 * floor((numerator + denominator / 2) / denominator) for positive integers.
 */
function halfUp(numerator, denominator) {
  return (numerator + denominator / 2n) / denominator;
}

/**
 * Convert a computed BigInt amount to a JSON integer, refusing values that
 * cannot be represented exactly (COST-001, COST-004).
 */
function toSafeInteger(value) {
  if (typeof value === 'bigint') {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new RangeError('Computed amount exceeds safe integer bounds');
    }
    return Number(value);
  }
  const big = BigInt(String(value));
  if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('Computed amount exceeds safe integer bounds');
  }
  return Number(big);
}

/**
 * Price a usage event at the pinned rates.
 *
 * api_call:     halfUp(quantity * rate, 1_000)
 * ai_tokens:    sum of halfUp(category * rate, 1_000_000) per category
 */
function priceEvent(input) {
  if (input.type === 'api_call') {
    const amountMicros = toSafeInteger(
      halfUp(BigInt(input.quantity) * RATES.api_call, CANONICAL.calls)
    );
    return { amountMicros, pricingVersion: PRICING_VERSION };
  }

  if (input.type !== 'ai_tokens') {
    throw new TypeError(`Unknown usage type: ${input.type}`);
  }

  const t = input.tokens;
  const amount = halfUp(BigInt(t.input) * RATES.token_input, CANONICAL.tokens) +
    halfUp(BigInt(t.cached_input) * RATES.token_cached_input, CANONICAL.tokens) +
    halfUp(BigInt(t.output) * RATES.token_output, CANONICAL.tokens) +
    halfUp(BigInt(t.reasoning) * RATES.token_reasoning, CANONICAL.tokens);

  return { amountMicros: toSafeInteger(amount), pricingVersion: PRICING_VERSION };
}

module.exports = {
  PRICING_VERSION,
  RATES,
  CANONICAL,
  halfUp,
  toSafeInteger,
  priceEvent
};
