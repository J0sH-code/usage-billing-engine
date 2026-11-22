/**
 * Terminal error handler.
 *
 * Every non-2xx response uses { error: { code, message, details, requestId } }.
 * Malformed JSON is a boundary error (400 malformed_json), never a 500.
 * Stack traces, SQL and secrets are never returned.
 */

module.exports = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  let status = 500;
  let code = 'internal_error';
  let message = 'An unexpected error occurred.';

  if (err && err.type === 'entity.parse.failed') {
    status = 400;
    code = 'malformed_json';
    message = 'Request body is not valid JSON.';
  } else if (err && err.type === 'entity.too.large') {
    status = 413;
    code = 'payload_too_large';
    message = 'Request body is too large.';
  } else if (err && Number.isInteger(err.statusCode) && err.statusCode < 500) {
    status = err.statusCode;
    code = err.errorCode || 'internal_error';
    message = err.message;
  }

  return res.status(status).json({
    error: {
      code,
      message,
      details: err && status < 500 ? err.details ?? null : null,
      requestId: req.context?.requestId ?? null
    }
  });
};
