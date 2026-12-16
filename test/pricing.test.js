'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const pricing = require('../src/config/pricing');

test('COST-007: the published token example prices at exactly 6,750 µ$', () => {
  const priced = pricing.priceEvent({
    type: 'ai_tokens',
    tokens: { input: 1200, cached_input: 800, output: 300, reasoning: 200 }
  });

  assert.equal(priced.amountMicros, 6750);
  assert.equal(priced.pricingVersion, '2026-11-v1');
});

test('COST-007: one api_call prices at 200 µ$', () => {
  const priced = pricing.priceEvent({ type: 'api_call', quantity: 1 });
  assert.equal(priced.amountMicros, 200);
});

test('COST-003: cached input is 25% of the input rate at equal quantity', () => {
  const input = pricing.priceEvent({
    type: 'ai_tokens',
    tokens: { input: 800, cached_input: 0, output: 0, reasoning: 0 }
  });
  const cached = pricing.priceEvent({
    type: 'ai_tokens',
    tokens: { input: 0, cached_input: 800, output: 0, reasoning: 0 }
  });

  assert.equal(input.amountMicros, 1000);
  assert.equal(cached.amountMicros, 250);
});

test('COST-003: reasoning is priced at the output rate', () => {
  const output = pricing.priceEvent({
    type: 'ai_tokens',
    tokens: { input: 0, cached_input: 0, output: 300, reasoning: 0 }
  });
  const reasoning = pricing.priceEvent({
    type: 'ai_tokens',
    tokens: { input: 0, cached_input: 0, output: 0, reasoning: 300 }
  });

  assert.equal(output.amountMicros, reasoning.amountMicros);
  assert.equal(output.amountMicros, 3000);
});

test('COST-004: halfUp examples round as specified', () => {
  assert.equal(pricing.halfUp(1n * pricing.RATES.token_input, pricing.CANONICAL.tokens), 1n);
  assert.equal(pricing.halfUp(500_000n * pricing.RATES.token_cached_input, pricing.CANONICAL.tokens), 156_250n);
});

test('COST-001: large quantities stay exact through BigInt arithmetic', () => {
  const priced = pricing.priceEvent({ type: 'api_call', quantity: 1000 });
  assert.equal(priced.amountMicros, 200_000);
});

test('COST-001: toSafeInteger rejects values above Number.MAX_SAFE_INTEGER', () => {
  assert.equal(pricing.toSafeInteger(6750n), 6750);
  assert.throws(() => pricing.toSafeInteger(BigInt(Number.MAX_SAFE_INTEGER) + 1n), RangeError);
});
