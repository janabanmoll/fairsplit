function randomValues(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

/** Small drop-in replacement for node:crypto randomBytes used by the Node app. */
export function randomBytes(length) {
  const bytes = randomValues(length);
  return {
    toString(encoding = 'hex') {
      if (encoding === 'hex') {
        return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      }
      return String.fromCharCode(...bytes);
    },
  };
}

/** Unbiased integer in [0, max). Replaces node:crypto randomInt. */
export function randomInt(max) {
  if (!Number.isInteger(max) || max <= 0 || max > 0x100000000) {
    throw new RangeError('max must be a positive integer up to 2^32');
  }
  const limit = Math.floor(0x100000000 / max) * max;
  let value;
  do {
    value = crypto.getRandomValues(new Uint32Array(1))[0];
  } while (value >= limit);
  return value % max;
}
