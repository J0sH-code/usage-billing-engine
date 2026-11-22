'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { periodFor, lastClosedPeriod, retryAfterSeconds } = require('../src/services/period');

test('QTA-005: a mid-month instant maps to UTC month bounds', () => {
  const period = periodFor('2026-11-14T10:00:00.000Z');
  assert.deepEqual(
    { start: period.start, end: period.end, resetsAt: period.resetsAt },
    { start: '2026-11-01', end: '2026-12-01', resetsAt: '2026-12-01T00:00:00.000Z' }
  );
});

test('QTA-005: the first instant of a month belongs to that month', () => {
  const period = periodFor('2026-12-01T00:00:00.000Z');
  assert.equal(period.start, '2026-12-01');
  assert.equal(period.end, '2027-01-01');
});

test('QTA-005: December rolls into the next year', () => {
  const period = periodFor('2026-12-31T23:59:59.999Z');
  assert.equal(period.start, '2026-12-01');
  assert.equal(period.end, '2027-01-01');
});

test('QTA-005: leap-year February has the correct bounds', () => {
  const period = periodFor('2028-02-29T12:00:00.000Z');
  assert.equal(period.start, '2028-02-01');
  assert.equal(period.end, '2028-03-01');
});

test('USG-004: lastClosedPeriod returns the previous month', () => {
  assert.equal(lastClosedPeriod('2026-12-01T00:00:00.000Z').start, '2026-11-01');
  assert.equal(lastClosedPeriod('2026-01-15T00:00:00.000Z').start, '2025-12-01');
});

test('QTA-003: Retry-After is positive whole seconds until reset', () => {
  assert.equal(
    retryAfterSeconds('2026-12-01T00:00:00.000Z', new Date('2026-11-30T23:59:30.000Z')),
    30
  );
  assert.equal(
    retryAfterSeconds('2026-12-01T00:00:00.000Z', new Date('2026-12-02T00:00:00.000Z')),
    1
  );
});
