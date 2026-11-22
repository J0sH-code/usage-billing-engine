/**
 * Entitlement helper (TEN-005).
 *
 * Entitlement is derived from the subscription mirror status; there is no
 * separate is_active flag. A tenant without a subscription row is a free
 * tenant and is always entitled, with effective status `active`.
 */

const ENTITLED_STATUSES = Object.freeze(['active', 'trialing']);
const ENTITLED = new Set(ENTITLED_STATUSES);

function isEntitled(status) {
  if (status === null || status === undefined) return true;
  return ENTITLED.has(status);
}

function effectiveStatus(status) {
  if (status === null || status === undefined) return 'active';
  return status;
}

function paymentRequiredMessage(status) {
  const label = status === null || status === undefined ? 'inactive' : status;
  return `Subscription is ${label}. Update payment to continue using metered features.`;
}

module.exports = { ENTITLED_STATUSES, isEntitled, effectiveStatus, paymentRequiredMessage };
