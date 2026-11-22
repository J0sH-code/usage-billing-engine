'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { validateUsageBody, validateIdempotencyKey } = require('../src/validators/usage');

test('MET-006: a well-formed api_call body is accepted', () => {
  assert.equal(validateUsageBody({ type: 'api_call', quantity: 1 }).ok, true);
});

test('MET-006: an unknown top-level field is rejected', () => {
  const result = validateUsageBody({ type: 'api_call', quantity: 1, planCode: 'pro' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.field === 'planCode' && e.issue === 'unexpected_field'));
});

test('MET-006: tokens on an api_call are rejected', () => {
  const result = validateUsageBody({
    type: 'api_call',
    quantity: 1,
    tokens: { input: 1, cached_input: 0, output: 0, reasoning: 0 }
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.field === 'tokens'));
});

test('MET-006: a string quantity is rejected', () => {
  const result = validateUsageBody({ type: 'api_call', quantity: '1' });
  assert.equal(result.ok, false);
});

test('MET-006: quantity out of 1..1000 is rejected', () => {
  assert.equal(validateUsageBody({ type: 'api_call', quantity: 0 }).ok, false);
  assert.equal(validateUsageBody({ type: 'api_call', quantity: 1001 }).ok, false);
});

test('MET-006: a negative token quantity is rejected', () => {
  const result = validateUsageBody({
    type: 'ai_tokens',
    tokens: { input: -1, cached_input: 0, output: 0, reasoning: 0 }
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.field === 'tokens.input'));
});

test('MET-006: every token category is required', () => {
  const result = validateUsageBody({
    type: 'ai_tokens',
    tokens: { input: 1, cached_input: 0, output: 0 }
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.field === 'tokens.reasoning'));
});

test('MET-006: an all-zero token request is rejected', () => {
  const result = validateUsageBody({
    type: 'ai_tokens',
    tokens: { input: 0, cached_input: 0, output: 0, reasoning: 0 }
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.issue === 'all_zero'));
});

test('MET-006: an unknown token category is rejected', () => {
  const result = validateUsageBody({
    type: 'ai_tokens',
    tokens: { input: 1, cached_input: 0, output: 0, reasoning: 0, total: 1 }
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.field === 'tokens.total'));
});

test('MET-006: quantity on an ai_tokens request is rejected', () => {
  const result = validateUsageBody({
    type: 'ai_tokens',
    quantity: 1,
    tokens: { input: 1, cached_input: 0, output: 0, reasoning: 0 }
  });
  assert.equal(result.ok, false);
});

test('MET-001: idempotency keys must be 8–255 printable ASCII characters', () => {
  assert.equal(validateIdempotencyKey(undefined).ok, false);
  assert.equal(validateIdempotencyKey('short').ok, false);
  assert.equal(validateIdempotencyKey('k-12345678').ok, true);
  assert.equal(validateIdempotencyKey('k-1234\n5678').ok, false);
});
