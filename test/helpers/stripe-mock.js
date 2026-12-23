'use strict';

/**
 * In-process Stripe Node SDK mock HTTP transport (zero network access).
 *
 * Extends Stripe's official `Stripe.HttpClient` and `Stripe.HttpClientResponse`
 * interfaces so the real `stripe` Node SDK handles request serialization,
 * `Stripe-Version` & `Authorization` headers, resource parsing, `StripeError`
 * construction, and HMAC-SHA256 webhook signature verification against
 * OpenAPI-shaped fixtures.
 */

const { Readable } = require('node:stream');
const Stripe = require('stripe');

const { STRIPE_API_VERSION, createStripeClient } = require('../../src/config/stripe');
const fixtures = require('../fixtures/stripe');

function parseFormEncoded(raw) {
  const result = {};
  if (!raw || typeof raw !== 'string') return result;

  const params = new URLSearchParams(raw);
  for (const [key, value] of params.entries()) {
    result[key] = value;
  }
  return result;
}

class MockStripeHttpResponse extends Stripe.HttpClientResponse {
  constructor(statusCode, headers, body) {
    super(statusCode, headers);
    this._body = body;
  }

  getRawResponse() {
    return {
      statusCode: this._statusCode,
      headers: this._headers
    };
  }

  toStream(streamCompleteCallback) {
    const stream = Readable.from([JSON.stringify(this._body)]);
    stream.on('end', () => {
      if (typeof streamCompleteCallback === 'function') {
        streamCompleteCallback();
      }
    });
    return stream;
  }

  async toJSON() {
    return this._body;
  }
}

class MockStripeHttpClient extends Stripe.HttpClient {
  constructor({
    priceIdPro = fixtures.DEFAULT_PRICE_ID_PRO,
    existingCustomers = [],
    subscriptionOverrides = {},
    responseOverrides = {}
  } = {}) {
    super();
    this.priceIdPro = priceIdPro;
    this.existingCustomers = existingCustomers.map((c) => fixtures.buildCustomerFixture(c));
    this.subscriptionOverrides = subscriptionOverrides;
    this.responseOverrides = responseOverrides;
    this.requests = [];
    this._customerSeq = 0;
    this._sessionSeq = 0;
    this._requestSeq = 0;
  }

  getClientName() {
    return 'mock-stripe-fixture-http-client';
  }

  getRequests(method, pathnamePrefix) {
    return this.requests.filter((r) => {
      if (method && r.method !== method) return false;
      if (pathnamePrefix && !r.pathname.startsWith(pathnamePrefix)) return false;
      return true;
    });
  }

  async makeRequest(host, port, path, method, headers, requestData, protocol, timeout) {
    const [pathname, queryString = ''] = path.split('?');
    const query = parseFormEncoded(queryString);
    const params = parseFormEncoded(requestData);
    const requestId = `req_test_${String(++this._requestSeq).padStart(4, '0')}`;

    const record = {
      host,
      port,
      protocol,
      timeout,
      method,
      path,
      pathname,
      query,
      headers: { ...headers },
      rawBody: requestData || '',
      params
    };
    this.requests.push(record);

    const responseHeaders = {
      'content-type': 'application/json',
      'request-id': requestId,
      'stripe-version': headers['Stripe-Version'] || STRIPE_API_VERSION
    };

    const overrideKey = `${method} ${pathname}`;
    if (typeof this.responseOverrides[overrideKey] === 'function') {
      const custom = await this.responseOverrides[overrideKey](record);
      return new MockStripeHttpResponse(
        custom.statusCode || 200,
        { ...responseHeaders, ...(custom.headers || {}) },
        custom.body
      );
    }

    // GET /v1/customers
    if (method === 'GET' && pathname === '/v1/customers') {
      const email = query.email;
      const matches = email
        ? this.existingCustomers.filter((c) => c.email === email)
        : this.existingCustomers;
      const limit = query.limit ? Number(query.limit) : matches.length;
      return new MockStripeHttpResponse(
        200,
        responseHeaders,
        fixtures.buildCustomerListFixture(matches.slice(0, limit))
      );
    }

    // POST /v1/customers
    if (method === 'POST' && pathname === '/v1/customers') {
      const id = `cus_test_created_${String(++this._customerSeq).padStart(4, '0')}`;
      const customer = fixtures.buildCustomerFixture({
        id,
        email: params.email || null,
        name: params.name || null,
        metadata: params['metadata[tenant_id]']
          ? { tenant_id: params['metadata[tenant_id]'] }
          : {}
      });
      this.existingCustomers.push(customer);
      return new MockStripeHttpResponse(200, responseHeaders, customer);
    }

    // POST /v1/checkout/sessions
    if (method === 'POST' && pathname === '/v1/checkout/sessions') {
      const id = `cs_test_session_${String(++this._sessionSeq).padStart(4, '0')}`;
      const session = fixtures.buildCheckoutSessionFixture({
        id,
        customer: params.customer || null,
        clientReferenceId: params.client_reference_id || null,
        successUrl: params.success_url,
        cancelUrl: params.cancel_url,
        metadata: {
          ...(params['metadata[tenant_id]'] ? { tenant_id: params['metadata[tenant_id]'] } : {}),
          ...(params['metadata[plan_code]'] ? { plan_code: params['metadata[plan_code]'] } : {})
        }
      });
      return new MockStripeHttpResponse(200, responseHeaders, session);
    }

    // GET /v1/subscriptions/:id
    if (method === 'GET' && pathname.startsWith('/v1/subscriptions/')) {
      const subId = pathname.slice('/v1/subscriptions/'.length);
      const override = this.subscriptionOverrides[subId] || {};
      const subscription = fixtures.buildSubscriptionFixture({
        id: subId,
        priceId: this.priceIdPro,
        ...override
      });
      return new MockStripeHttpResponse(200, responseHeaders, subscription);
    }

    return new MockStripeHttpResponse(
      404,
      responseHeaders,
      fixtures.buildStripeErrorFixture({
        type: 'invalid_request_error',
        code: 'resource_missing',
        message: `Unmocked Stripe test endpoint: ${method} ${pathname}`
      })
    );
  }
}

function createMockStripeHarness({
  secretKey = 'sk_test_local-mock-fixture',
  webhookSecret = 'whsec_test-local',
  priceIdPro = fixtures.DEFAULT_PRICE_ID_PRO,
  existingCustomers = [],
  subscriptionOverrides = {},
  responseOverrides = {}
} = {}) {
  const httpClient = new MockStripeHttpClient({
    priceIdPro,
    existingCustomers,
    subscriptionOverrides,
    responseOverrides
  });

  const stripe = createStripeClient(secretKey, {
    httpClient,
    maxNetworkRetries: 0,
    telemetry: false
  });

  function signWebhookPayload(eventObj, { secret = webhookSecret, timestamp } = {}) {
    const payload = typeof eventObj === 'string' ? eventObj : JSON.stringify(eventObj);
    const opts = { payload, secret };
    if (timestamp !== undefined) {
      opts.timestamp = timestamp;
    }
    return {
      payload,
      signature: stripe.webhooks.generateTestHeaderString(opts)
    };
  }

  return {
    stripe,
    httpClient,
    secretKey,
    webhookSecret,
    priceIdPro,
    signWebhookPayload
  };
}

module.exports = {
  MockStripeHttpResponse,
  MockStripeHttpClient,
  createMockStripeHarness
};
