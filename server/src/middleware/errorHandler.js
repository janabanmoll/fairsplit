export function notFoundHandler(req, res) {
  res.status(404).json({ error: { message: `Cannot ${req.method} ${req.path}`, code: 'not_found' } });
}

export function errorHandler(error, _req, res, next) {
  if (res.headersSent) return next(error);

  const status = error.status || (error.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error('[fairsplit] unexpected error:', error);

  res.status(status).json({
    error: {
      message: status >= 500 ? 'Something went wrong on our end. Please try again.' : error.message,
      code: error.code || 'error',
    },
  });
}
