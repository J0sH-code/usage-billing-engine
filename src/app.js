require('./config/env');

const express = require('express');

const requestId = require('./middleware/request-id');
const healthRoutes = require('./routes/health.routes');
const webhookRoutes = require('./routes/webhook.routes');
const usageRoutes = require('./routes/usage.routes');
const billingRoutes = require('./routes/billing.routes');
const errorEnvelope = require('./middleware/error-envelope');

const app = express();

app.disable('x-powered-by');

// Request ID is assigned before any handler so every error body can carry it.
app.use(requestId);

// Health is mounted before the JSON parser and needs no tenant header.
app.use('/health', healthRoutes);

// Stripe webhook MUST mount before express.json() so signature verification
// sees the exact raw request bytes (BILL-003, ADR-0003).
app.use('/webhooks', webhookRoutes);

// Billable and billing routes parse JSON and resolve the tenant themselves.
app.use(express.json({ limit: '100kb' }));
app.use('/v1/usage', usageRoutes);
app.use('/v1/billing', billingRoutes);

app.use((req, res) => {
  res.status(404).json({
    error: {
      code: 'not_found',
      message: 'Route not found',
      details: null,
      requestId: req.context?.requestId ?? null
    }
  });
});

app.use(errorEnvelope);

module.exports = app;
