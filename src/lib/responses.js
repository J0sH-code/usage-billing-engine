/**
 * HTTP response helpers. These know about `res`; services and repositories
 * never import this module.
 */

function errorBody(code, message, details, requestId) {
  return {
    error: {
      code,
      message,
      details: details ?? null,
      requestId: requestId ?? null
    }
  };
}

function sendError(res, status, code, message, details, req, headers = {}) {
  for (const [name, value] of Object.entries(headers)) {
    res.setHeader(name, value);
  }
  return res.status(status).json(errorBody(code, message, details, req?.context?.requestId));
}

function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

module.exports = { errorBody, sendError, asyncHandler };
