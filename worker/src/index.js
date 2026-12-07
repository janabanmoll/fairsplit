import { DurableObject } from 'cloudflare:workers';
import { setEnv } from './config.js';
import { initializeDatabase, setDatabase } from './db.js';
import app from './app.js';

const DEFAULT_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:41730', 'https://localhost', 'capacitor://localhost'];
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;

function allowedOrigin(origin, env) {
  if (!origin) return false;
  const configured = (env.ALLOWED_ORIGINS || DEFAULT_ORIGINS.join(','))
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return (
    configured.includes(origin) ||
    /^https:\/\/[^.]+\.netlify\.app$/.test(origin) ||
    /^https:\/\/[^.]+\.pages\.dev$/.test(origin) ||
    /^https:\/\/[^.]+\.workers\.dev$/.test(origin)
  );
}

function createResponse() {
  const headers = new Headers();
  return {
    statusCode: 200,
    headers,
    body: '',
    finished: false,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(name, value) {
      this.headers.set(name, String(value));
      return this;
    },
    json(data) {
      this.set('Content-Type', 'application/json; charset=utf-8');
      this.body = JSON.stringify(data);
      this.finished = true;
      return this;
    },
    send(body) {
      this.body = String(body);
      this.finished = true;
      return this;
    },
  };
}

/** One SQLite-backed object owns the whole app database and serializes writes. */
export class FairStackAPI extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    setEnv(env);
    setDatabase(ctx.storage.sql, ctx.storage);
    initializeDatabase();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (Number(request.headers.get('content-length')) > MAX_REQUEST_BYTES) {
      return Response.json({ error: { message: 'Request body is too large', code: 'payload_too_large' } }, { status: 413 });
    }
    const req = {
      method: request.method,
      url: `${url.pathname}${url.search}`,
      headers: Object.fromEntries(request.headers.entries()),
      params: {},
      body: {},
      ip: request.headers.get('CF-Connecting-IP') || request.headers.get('x-forwarded-for') || '',
    };
    Object.defineProperty(req, 'path', { get: () => url.pathname });
    Object.defineProperty(req, 'query', {
      get: () => Object.fromEntries(new URL(`http://worker${req.url}`).searchParams),
    });

    if (!['GET', 'HEAD'].includes(request.method)) {
      const text = await request.text();
      if (new TextEncoder().encode(text).byteLength > MAX_REQUEST_BYTES) {
        return Response.json({ error: { message: 'Request body is too large', code: 'payload_too_large' } }, { status: 413 });
      }
      req.rawBody = text;
      if (text) {
        try {
          req.body = JSON.parse(text);
        } catch {
          req.body = {};
        }
      }
    }

    const res = createResponse();
    await app.handle(req, res, (error) => {
      if (res.finished) return;
      if (error) {
        res.status(500).json({ error: { message: 'Something went wrong on our end. Please try again.', code: 'error' } });
        return;
      }
      res.status(404).json({ error: { message: `Cannot ${req.method} ${req.path}`, code: 'not_found' } });
    });

    return new Response(res.body, { status: res.statusCode, headers: res.headers });
  }
}

function withCors(response, request, env) {
  const output = new Response(response.body, response);
  output.headers.set('X-Content-Type-Options', 'nosniff');
  output.headers.set('X-Frame-Options', 'DENY');
  output.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  output.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (new URL(request.url).protocol === 'https:') {
    output.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  const origin = request.headers.get('Origin');
  if (allowedOrigin(origin, env)) {
    output.headers.set('Access-Control-Allow-Origin', origin);
    output.headers.set('Vary', 'Origin');
    output.headers.set('Access-Control-Allow-Credentials', 'true');
    output.headers.set('Access-Control-Expose-Headers', 'X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset');
  }
  return output;
}

export default {
  async fetch(request, env) {
    const jwtSecret = env?.JWT_SECRET;
    if (!jwtSecret || jwtSecret.length < 32) {
      return new Response(JSON.stringify({
        error: {
          message: 'The server is not configured',
          code: 'server_configuration_error',
        },
      }), {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') {
      const headers = new Headers({
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, content-type, x-workspace-id, idempotency-key',
        'Access-Control-Max-Age': '86400',
      });
      if (allowedOrigin(origin, env)) {
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Vary', 'Origin');
      }
      return new Response(null, { status: 204, headers });
    }

    const id = env.API.idFromName('fairstack-main');
    const stub = env.API.get(id);
    const response = await stub.fetch(request);
    return withCors(response, request, env);
  },

  async scheduled(_controller, env, ctx) {
    const id = env.API.idFromName('fairstack-main');
    const stub = env.API.get(id);
    ctx.waitUntil(
      stub.fetch(
        new Request('https://fairsplit.internal/api/internal/jobs', {
          method: 'POST',
          headers: { 'x-jobs-token': env.JOBS_TOKEN || '' },
        }),
      ),
    );
  },
};
