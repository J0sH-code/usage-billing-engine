'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { isEntitled, effectiveStatus, paymentRequiredMessage } = require('../src/services/entitlement');

test('TEN-005: active and trialing are entitled', () => {
  assert.equal(isEntitled('active'), true);
  assert.equal(isEntitled('trialing'), true);
});

test('TEN-005: every other status is unentitled', () => {
  for (const status of ['past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused']) {
    assert.equal(isEntitled(status), false, status);
  }
});

test('TEN-004: a tenant with no subscription is entitled and reports active', () => {
  assert.equal(isEntitled(null), true);
  assert.equal(effectiveStatus(undefined), 'active');
});

test('QTA-006: the 402 message names the status without internal identifiers', () => {
  const message = paymentRequiredMessage('past_due');
  assert.match(message, /past_due/);
  assert.match(message, /Update payment/);
});
