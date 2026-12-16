/**
 * Request ID middleware.
 * 
 * Generates a UUID v4 request ID and adds it to req.context.
 * Echoes the X-Request-Id header if supplied, otherwise generates one.
 * The ID is passed through to all downstream services.
 */

const crypto = require('node:crypto');

const SAFE_REQUEST_ID = /^[\x21-\x7E]{1,128}$/;

function generateRequestId() {
  return crypto.randomUUID();
}

module.exports = (req, res, next) => {
  // Echo X-Request-Id if supplied and safe printable ASCII, otherwise generate one.
  const supplied = req.headers['x-request-id'];
  const requestId = typeof supplied === 'string' && SAFE_REQUEST_ID.test(supplied)
    ? supplied
    : generateRequestId();
  req.context = { requestId };
  res.setHeader('X-Request-Id', requestId);
  next();
};