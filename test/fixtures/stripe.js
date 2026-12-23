'use strict';

/**
 * Stripe test-mode fixtures conforming to the Stripe OpenAPI specification
 * for API version 2023-10-16 (stripe-node v14).
 *
 * All objects carry `livemode: false` and synthetic test identifiers.
 */

const { STRIPE_API_VERSION } = require('../../src/config/stripe');

const DEFAULT_CREATED_UNIX = 1793491200; // 2026-11-01T00:00:00Z
const DEFAULT_PERIOD_END_UNIX = 1796083200; // 2026-12-01T00:00:00Z
const DEFAULT_PRICE_ID_PRO = 'price_test_pro_monthly';

function buildPriceFixture({
  id = DEFAULT_PRICE_ID_PRO,
  unitAmount = 4900,
  currency = 'usd',
  interval = 'month',
  product = 'prod_test_pro'
} = {}) {
  return {
    id,
    object: 'price',
    active: true,
    billing_scheme: 'per_unit',
    created: DEFAULT_CREATED_UNIX,
    currency,
    livemode: false,
    lookup_key: null,
    metadata: {},
    nickname: 'Pro Monthly',
    product,
    recurring: {
      aggregate_usage: null,
      interval,
      interval_count: 1,
      usage_type: 'licensed'
    },
    tax_behavior: 'unspecified',
    type: 'recurring',
    unit_amount: unitAmount,
    unit_amount_decimal: String(unitAmount)
  };
}

function buildCustomerFixture({
  id = 'cus_test_created_0001',
  email = 'free@example.com',
  name = 'Demo Free Co',
  metadata = {}
} = {}) {
  return {
    id,
    object: 'customer',
    balance: 0,
    created: DEFAULT_CREATED_UNIX,
    currency: 'usd',
    default_source: null,
    delinquent: false,
    description: null,
    email,
    invoice_prefix: 'TEST001',
    livemode: false,
    metadata: { ...metadata },
    name
  };
}

function buildCustomerListFixture(customers = []) {
  return {
    object: 'list',
    url: '/v1/customers',
    has_more: false,
    data: customers
  };
}

function buildCheckoutSessionFixture({
  id = 'cs_test_session_0001',
  customer = 'cus_test_created_0001',
  subscription = null,
  clientReferenceId = null,
  successUrl = 'http://localhost:3000/billing/success',
  cancelUrl = 'http://localhost:3000/billing/cancel',
  metadata = {},
  status = 'open',
  paymentStatus = 'unpaid',
  expiresAt = Math.floor(Date.now() / 1000) + 3600
} = {}) {
  return {
    id,
    object: 'checkout.session',
    cancel_url: cancelUrl,
    client_reference_id: clientReferenceId,
    created: DEFAULT_CREATED_UNIX,
    currency: 'usd',
    customer,
    expires_at: expiresAt,
    livemode: false,
    metadata: { ...metadata },
    mode: 'subscription',
    payment_status: paymentStatus,
    status,
    subscription,
    success_url: successUrl,
    url: `https://checkout.stripe.com/c/pay/${id}`
  };
}

function buildSubscriptionFixture({
  id = 'sub_test_0001',
  customer = 'cus_test_created_0001',
  status = 'active',
  priceId = DEFAULT_PRICE_ID_PRO,
  cancelAtPeriodEnd = false,
  currentPeriodStart = DEFAULT_CREATED_UNIX,
  currentPeriodEnd = DEFAULT_PERIOD_END_UNIX,
  metadata = {}
} = {}) {
  return {
    id,
    object: 'subscription',
    cancel_at_period_end: Boolean(cancelAtPeriodEnd),
    canceled_at: status === 'canceled' ? DEFAULT_CREATED_UNIX : null,
    collection_method: 'charge_automatically',
    created: DEFAULT_CREATED_UNIX,
    currency: 'usd',
    current_period_start: currentPeriodStart,
    current_period_end: currentPeriodEnd,
    customer,
    items: {
      object: 'list',
      url: `/v1/subscription_items?subscription=${id}`,
      has_more: false,
      data: [
        {
          id: `si_${id}`,
          object: 'subscription_item',
          created: DEFAULT_CREATED_UNIX,
          metadata: {},
          price: buildPriceFixture({ id: priceId }),
          quantity: 1,
          subscription: id
        }
      ]
    },
    livemode: false,
    metadata: { ...metadata },
    status
  };
}

function buildStripeEventFixture({
  id = 'evt_test_0001',
  type,
  dataObject,
  apiVersion = STRIPE_API_VERSION,
  created = DEFAULT_CREATED_UNIX
}) {
  return {
    id,
    object: 'event',
    api_version: apiVersion,
    created,
    data: {
      object: dataObject
    },
    livemode: false,
    pending_webhooks: 1,
    request: {
      id: `req_test_${id}`,
      idempotency_key: null
    },
    type
  };
}

function buildStripeErrorFixture({
  type = 'invalid_request_error',
  code = 'resource_missing',
  message = 'No such resource in test fixture',
  param = null
} = {}) {
  const error = { type, code, message };
  if (param) error.param = param;
  return { error };
}

function checkoutCompletedEvent({
  eventId = 'evt_checkout_done_0001',
  sessionId = 'cs_test_session_0001',
  customerId = 'cus_test_free_upgraded',
  subscriptionId = 'sub_test_free_upgraded',
  tenantId,
  planCode = 'pro',
  apiVersion = STRIPE_API_VERSION
}) {
  return buildStripeEventFixture({
    id: eventId,
    type: 'checkout.session.completed',
    apiVersion,
    dataObject: buildCheckoutSessionFixture({
      id: sessionId,
      customer: customerId,
      subscription: subscriptionId,
      clientReferenceId: tenantId || null,
      status: 'complete',
      paymentStatus: 'paid',
      metadata: {
        ...(tenantId ? { tenant_id: tenantId } : {}),
        ...(planCode ? { plan_code: planCode } : {})
      }
    })
  });
}

function subscriptionUpdatedEvent({
  eventId = 'evt_sub_upd_0001',
  subscriptionId = 'sub_seed_demo_pro',
  customerId = 'cus_seed_demo_pro',
  status = 'active',
  priceId = DEFAULT_PRICE_ID_PRO,
  cancelAtPeriodEnd = false,
  currentPeriodStart = DEFAULT_CREATED_UNIX,
  currentPeriodEnd = DEFAULT_PERIOD_END_UNIX,
  tenantId,
  planCode
}) {
  return buildStripeEventFixture({
    id: eventId,
    type: 'customer.subscription.updated',
    dataObject: buildSubscriptionFixture({
      id: subscriptionId,
      customer: customerId,
      status,
      priceId,
      cancelAtPeriodEnd,
      currentPeriodStart,
      currentPeriodEnd,
      metadata: {
        ...(tenantId ? { tenant_id: tenantId } : {}),
        ...(planCode ? { plan_code: planCode } : {})
      }
    })
  });
}

function subscriptionDeletedEvent({
  eventId = 'evt_sub_del_0001',
  subscriptionId = 'sub_seed_demo_pro',
  customerId = 'cus_seed_demo_pro',
  priceId = DEFAULT_PRICE_ID_PRO,
  currentPeriodStart = DEFAULT_CREATED_UNIX,
  currentPeriodEnd = DEFAULT_PERIOD_END_UNIX,
  tenantId
}) {
  return buildStripeEventFixture({
    id: eventId,
    type: 'customer.subscription.deleted',
    dataObject: buildSubscriptionFixture({
      id: subscriptionId,
      customer: customerId,
      status: 'canceled',
      priceId,
      cancelAtPeriodEnd: false,
      currentPeriodStart,
      currentPeriodEnd,
      metadata: tenantId ? { tenant_id: tenantId } : {}
    })
  });
}

function unsupportedInvoiceCreatedEvent({
  eventId = 'evt_unsupported_01',
  invoiceId = 'in_test_01'
} = {}) {
  return buildStripeEventFixture({
    id: eventId,
    type: 'invoice.created',
    dataObject: {
      id: invoiceId,
      object: 'invoice',
      currency: 'usd',
      livemode: false,
      status: 'draft'
    }
  });
}

module.exports = {
  DEFAULT_CREATED_UNIX,
  DEFAULT_PERIOD_END_UNIX,
  DEFAULT_PRICE_ID_PRO,
  buildPriceFixture,
  buildCustomerFixture,
  buildCustomerListFixture,
  buildCheckoutSessionFixture,
  buildSubscriptionFixture,
  buildStripeEventFixture,
  buildStripeErrorFixture,
  checkoutCompletedEvent,
  subscriptionUpdatedEvent,
  subscriptionDeletedEvent,
  unsupportedInvoiceCreatedEvent
};
