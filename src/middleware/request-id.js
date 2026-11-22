/**
 * Request ID middleware.
 * 
 * Generates a UUID v4 request ID and adds it to req.context.
 * Echoes the X-Request-Id header if supplied, otherwise generates one.
 * The ID is passed through to all downstream services.
 */

function generateRequestId() {
  // UUID v4: random 32 hex digits with 4 version bits set
  const hex = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
  return hex;
}

module.exports = (req, res, next) => {
  // Echo X-Request-Id if supplied by the client, otherwise generate one
  const requestId = req.headers['x-request-id'] || generateRequestId();
  req.context = { requestId };
  res.setHeader('X-Request-Id', requestId);
  next();
};