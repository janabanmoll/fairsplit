const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const base64UrlPattern = /^[A-Za-z0-9_-]+$/;
let cachedKeys = null;
let cachedKeysExpiresAt = 0;

export class GoogleIdentityError extends Error {
  constructor(code) {
    super(code === 'provider_unavailable' ? 'Google verification is unavailable' : 'Invalid Google identity token');
    this.name = 'GoogleIdentityError';
    this.code = code;
  }
}

function decodeBase64Url(value) {
  if (!base64UrlPattern.test(value)) throw new GoogleIdentityError('invalid_token');
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJson(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function fetchSigningKeys(fetchImpl, now) {
  if (cachedKeys && cachedKeysExpiresAt > now) return cachedKeys;

  let response;
  try {
    const options =
      typeof globalThis.AbortSignal?.timeout === 'function'
        ? { signal: globalThis.AbortSignal.timeout(5000) }
        : {};
    response = await fetchImpl(GOOGLE_CERTS_URL, options);
  } catch {
    throw new GoogleIdentityError('provider_unavailable');
  }
  if (!response.ok) throw new GoogleIdentityError('provider_unavailable');

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new GoogleIdentityError('provider_unavailable');
  }
  if (!Array.isArray(payload.keys)) throw new GoogleIdentityError('provider_unavailable');

  const maxAge = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/i)?.[1]) || 300;
  cachedKeys = payload.keys.filter(
    (key) => key && typeof key === 'object' && key.kty === 'RSA' && typeof key.kid === 'string',
  );
  cachedKeysExpiresAt = now + Math.min(maxAge, 3600) * 1000;
  return cachedKeys;
}

export async function verifyGoogleIdentityToken(token, clientId, { fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (typeof clientId !== 'string' || !clientId) throw new GoogleIdentityError('invalid_token');
  if (typeof token !== 'string' || token.length > 8192) throw new GoogleIdentityError('invalid_token');

  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) throw new GoogleIdentityError('invalid_token');

  let header;
  let claims;
  let signature;
  try {
    header = decodeJson(parts[0]);
    claims = decodeJson(parts[1]);
    signature = decodeBase64Url(parts[2]);
  } catch (error) {
    if (error instanceof GoogleIdentityError) throw error;
    throw new GoogleIdentityError('invalid_token');
  }
  if (
    !header ||
    typeof header !== 'object' ||
    Array.isArray(header) ||
    !claims ||
    typeof claims !== 'object' ||
    Array.isArray(claims)
  ) {
    throw new GoogleIdentityError('invalid_token');
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new GoogleIdentityError('invalid_token');
  }

  let keys = await fetchSigningKeys(fetchImpl, now);
  let signingKey = keys.find((key) => key.kid === header.kid);
  if (!signingKey) {
    cachedKeys = null;
    cachedKeysExpiresAt = 0;
    keys = await fetchSigningKeys(fetchImpl, now);
    signingKey = keys.find((key) => key.kid === header.kid);
  }
  if (!signingKey) throw new GoogleIdentityError('invalid_token');

  let publicKey;
  try {
    publicKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      signingKey,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
  } catch {
    throw new GoogleIdentityError('invalid_token');
  }

  let signatureValid;
  try {
    signatureValid = await globalThis.crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      publicKey,
      signature,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    throw new GoogleIdentityError('invalid_token');
  }
  if (!signatureValid) throw new GoogleIdentityError('invalid_token');

  const nowSeconds = Math.floor(now / 1000);
  const audienceMatches = claims.aud === clientId || (Array.isArray(claims.aud) && claims.aud.includes(clientId));
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  if (
    !GOOGLE_ISSUERS.has(claims.iss) ||
    !audienceMatches ||
    (claims.azp && claims.azp !== clientId) ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= nowSeconds ||
    !Number.isFinite(claims.iat) ||
    claims.iat > nowSeconds + 60 ||
    claims.exp - claims.iat > 3700 ||
    typeof claims.sub !== 'string' ||
    !claims.sub ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    (claims.email_verified !== true && claims.email_verified !== 'true')
  ) {
    throw new GoogleIdentityError('invalid_token');
  }

  return {
    sub: claims.sub,
    email,
    name: typeof claims.name === 'string' ? claims.name.trim() : '',
  };
}
