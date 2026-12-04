export class HttpError extends Error {
  constructor(status, message, code = 'error') {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export const badRequest = (message) => new HttpError(400, message, 'bad_request');
export const unauthorized = (message = 'Please sign in to continue') => new HttpError(401, message, 'unauthorized');
export const forbidden = (message = 'You do not have access to this resource') => new HttpError(403, message, 'forbidden');
export const notFound = (message = 'Resource not found') => new HttpError(404, message, 'not_found');
export const conflict = (message) => new HttpError(409, message, 'conflict');
export const unavailable = (message) => new HttpError(503, message, 'service_unavailable');
export const tooMany = (message = 'Too many requests. Please slow down and try again.') =>
  new HttpError(429, message, 'rate_limited');
