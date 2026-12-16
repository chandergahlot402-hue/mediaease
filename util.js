// Shared helpers: errors, MIME/extension mapping, JSON fetching, filenames.

export class MediaError extends Error {
  /**
   * @param {string} code    machine-readable code the UI maps to a friendly title
   * @param {string} message plain-language explanation shown to the user
   * @param {number} status  HTTP status for the API response
   */
  constructor(code, message, status = 422) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const MIME_BY_EXT = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  ogv: 'video/ogg', mkv: 'video/x-matroska',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4',
};

const EXT_BY_MIME = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/svg+xml': 'svg', 'image/tiff': 'tif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/ogg': 'ogv',
  'video/x-matroska': 'mkv',
  'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/flac': 'flac', 'audio/mp4': 'm4a',
};

export function extFromUrl(url) {
  try {
    const m = new URL(url).pathname.match(/\.([a-z0-9]{2,5})$/i);
    return m ? m[1].toLowerCase() : '';
  } catch {
    return '';
  }
}

/** Strip parameters such as "; codecs=..." and lowercase. */
export function cleanMime(mime) {
  return String(mime || '').split(';')[0].trim().toLowerCase();
}

export function mimeFromExt(ext) {
  return MIME_BY_EXT[String(ext || '').toLowerCase()] || '';
}

export function extFromMime(mime) {
  return EXT_BY_MIME[cleanMime(mime)] || '';
}

/** Media kind shown in the UI: image, gif, video or audio. */
export function kindFromMime(mime) {
  const m = cleanMime(mime);
  if (m === 'image/gif') return 'gif';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  return '';
}

export function isMediaMime(mime) {
  return Boolean(kindFromMime(mime));
}

/** Fill in mime/ext for a format from whatever the provider knew. */
export function completeFormat(f) {
  const ext = f.ext || extFromMime(f.mime) || extFromUrl(f.url) || '';
  const mime = cleanMime(f.mime) || mimeFromExt(ext) || '';
  return { ...f, ext: ext || extFromMime(mime) || 'bin', mime };
}

/**
 * fetch() that returns parsed JSON and turns failures into MediaError.
 * `onError(status, body)` may return a MediaError for provider-specific messages.
 */
export async function fetchJson(url, { headers = {}, timeout = 15000, onError } = {}) {
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
  } catch (err) {
    throw new MediaError('UPSTREAM', `Couldn't reach ${new URL(url).hostname}. Please try again in a moment.`, 502);
  }
  let body = null;
  const text = await res.text();
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 300) }; }
  if (!res.ok) {
    const custom = onError?.(res.status, body);
    if (custom) throw custom;
    throw new MediaError('UPSTREAM', `${new URL(url).hostname} answered with an error (${res.status}).`, 502);
  }
  return body;
}

/** First line of a caption/description, trimmed for display. */
export function shortTitle(text, max = 90) {
  const line = String(text || '').split(/\r?\n/).map(s => s.trim()).find(Boolean) || '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

export function stripHtml(html) {
  return String(html || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
}

/** Safe, readable download filename: platform-title-quality.ext */
export function buildFileName(platform, title, label, ext) {
  const slug = s => String(s || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
  const parts = [platform, slug(title).slice(0, 60), slug(label)].filter(Boolean);
  return `${parts.join('-') || 'media'}.${ext || 'bin'}`;
}
