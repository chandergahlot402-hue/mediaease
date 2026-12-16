// Outbound requests to user-supplied or provider-supplied URLs.
// Every hop (including redirects) is checked so the server can't be used to
// reach private networks, localhost or cloud metadata endpoints (SSRF).

import dns from 'node:dns/promises';
import net from 'node:net';
import { MediaError } from './util.js';

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;
}

const PRIVATE_V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 3],
].map(([base, bits]) => [ipv4ToInt(base), bits]);

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return PRIVATE_V4.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (base & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
  }
  return true;
}

export async function assertPublicHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new MediaError('INVALID_URL', 'That address points to a private network and can’t be used.', 400);
  }
  let addresses;
  if (net.isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = (await dns.lookup(host, { all: true })).map(a => a.address);
    } catch {
      throw new MediaError('NOT_FOUND', `The website ${host} couldn’t be found. Check the link and try again.`, 404);
    }
  }
  if (!addresses.length || addresses.some(isPrivateIp)) {
    throw new MediaError('INVALID_URL', 'That address points to a private network and can’t be used.', 400);
  }
}

/**
 * fetch() with manual, re-checked redirects and a timeout that only covers
 * connecting + headers (so long downloads can still stream).
 * Returns { res, finalUrl }.
 */
export async function safeFetch(url, { method = 'GET', headers = {}, maxRedirects = 5, timeout = 15000 } = {}) {
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new MediaError('INVALID_URL', 'Only http and https links are supported.', 400);
    }
    await assertPublicHost(u.hostname);

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    let res;
    try {
      res = await fetch(current, { method, headers, redirect: 'manual', signal: ctrl.signal });
    } catch {
      throw new MediaError('UPSTREAM', `Couldn’t reach ${u.hostname}. Please try again in a moment.`, 502);
    } finally {
      clearTimeout(timer);
    }

    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      res.body?.cancel().catch(() => {});
      current = new URL(location, current).href;
      continue;
    }
    return { res, finalUrl: current };
  }
  throw new MediaError('UPSTREAM', 'The link redirected too many times.', 502);
}

/** Best-effort file size via HEAD (falls back to a 1-byte range GET). */
export async function probeSize(url, headers = {}) {
  try {
    const { res } = await safeFetch(url, { method: 'HEAD', headers, timeout: 5000 });
    const len = Number(res.headers.get('content-length'));
    if (res.ok && len > 0) return len;
  } catch { /* fall through */ }
  try {
    const { res } = await safeFetch(url, { headers: { ...headers, Range: 'bytes=0-0' }, timeout: 5000 });
    res.body?.cancel().catch(() => {});
    const range = res.headers.get('content-range');
    const total = range && Number(range.split('/')[1]);
    if (total > 0) return total;
  } catch { /* unknown */ }
  return null;
}
