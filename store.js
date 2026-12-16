// Short-lived tokens that map to media URLs the server itself resolved.
// The download endpoint only streams URLs registered here, never arbitrary input.

import crypto from 'node:crypto';

const TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_ENTRIES = 5000;
const entries = new Map();

export function register(url, meta = {}) {
  if (entries.size >= MAX_ENTRIES) sweep(true);
  const token = crypto.randomBytes(18).toString('base64url');
  entries.set(token, { url, ...meta, expires: Date.now() + TTL_MS });
  return token;
}

export function lookup(token) {
  const e = entries.get(token);
  if (!e) return null;
  if (e.expires < Date.now()) {
    entries.delete(token);
    return null;
  }
  return e;
}

function sweep(force = false) {
  const now = Date.now();
  for (const [k, v] of entries) if (v.expires < now) entries.delete(k);
  if (force && entries.size >= MAX_ENTRIES) {
    // Drop the oldest quarter.
    const drop = Math.ceil(entries.size / 4);
    let i = 0;
    for (const k of entries.keys()) { if (i++ >= drop) break; entries.delete(k); }
  }
}

setInterval(sweep, 10 * 60 * 1000).unref();
