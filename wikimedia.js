// Wikimedia Commons / Wikipedia – open MediaWiki API. Files are freely licensed;
// the licence and author are passed to the UI so users can credit them.
// Videos include the transcoded renditions (240p … 1080p) Wikimedia provides.

import { MediaError, fetchJson, shortTitle, stripHtml, cleanMime, extFromUrl } from '../util.js';

const HOST = /(^|\.)(wikimedia\.org|wikipedia\.org)$/i;

export const userAgent = () =>
  `MediaEase/1.0 (self-hosted media downloader; ${process.env.CONTACT_EMAIL || 'admin@example.com'})`;

/** Work out which wiki to ask and the file name from any Commons/Wikipedia/upload link. */
export function parseWikiLink(u) {
  const host = u.hostname.toLowerCase();
  const decode = s => decodeURIComponent(s.replace(/\+/g, ' ')).replace(/_/g, ' ');

  if (host === 'upload.wikimedia.org') {
    const parts = u.pathname.split('/').filter(Boolean); // wikipedia/commons/[thumb/]a/ab/Name.jpg[/640px-Name.jpg]
    const project = parts[0] === 'wikipedia' ? parts[1] : null;
    const i = parts.findIndex((p, k) => k > 1 && p.length === 1 && parts[k + 1]?.length === 2);
    if (!project || i < 0 || !parts[i + 2]) return null;
    const apiHost = project === 'commons' ? 'commons.wikimedia.org' : `${project}.wikipedia.org`;
    return { apiHost, file: decode(parts[i + 2]) };
  }

  const fromHash = u.hash.match(/\/media\/(?:File|Image):(.+)$/i)?.[1];
  const fromPath = u.pathname.match(/\/wiki\/(?:File|Image):(.+)$/i)?.[1];
  const fromQuery = u.searchParams.get('title')?.match(/^(?:File|Image):(.+)$/i)?.[1];
  const raw = fromHash || fromPath || fromQuery;
  if (!raw) return null;
  return { apiHost: host.replace(/^m\./, '').replace('.m.', '.'), file: decode(raw) };
}

function heightLabel(h) {
  return h ? `${h}p` : '';
}

export default {
  id: 'wikimedia',
  name: 'Wikimedia Commons',
  kinds: ['Free images', 'Videos', 'Audio'],
  setup: 'Works without a key.',
  match: u => HOST.test(u.hostname),
  configured: () => true,
  requestHeaders: () => ({ 'User-Agent': userAgent() }),

  async resolve(u) {
    const ref = parseWikiLink(u);
    if (!ref) {
      throw new MediaError('INVALID_URL', 'Use the link of a file page (it contains “File:”), or the media viewer link of an image.', 400);
    }
    const api = `https://${ref.apiHost}/w/api.php?action=query&format=json&formatversion=2&origin=*`
      + `&titles=${encodeURIComponent(`File:${ref.file}`)}`
      + '&prop=imageinfo|videoinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=800&viprop=url|size|mime|derivatives';
    const data = await fetchJson(api, { headers: this.requestHeaders() });
    const page = data?.query?.pages?.[0];
    const info = page?.videoinfo?.[0] || page?.imageinfo?.[0];
    if (!page || page.missing && !info || !info?.url) {
      throw new MediaError('NOT_FOUND', 'That file doesn’t exist on Wikimedia (it may have been renamed or deleted).', 404);
    }

    const meta = page.imageinfo?.[0]?.extmetadata || {};
    const title = shortTitle(stripHtml(meta.ObjectName?.value) || ref.file.replace(/\.[a-z0-9]+$/i, ''));
    const mime = cleanMime(info.mime);
    const isVideo = mime.startsWith('video/') || (mime === 'application/ogg' && info.height > 0);
    const isAudio = mime.startsWith('audio/') || (mime === 'application/ogg' && !info.height);

    const formats = [{
      label: isVideo ? `Original ${heightLabel(info.height)}`.trim() : 'Original',
      url: info.url,
      mime: mime === 'application/ogg' ? (isVideo ? 'video/ogg' : 'audio/ogg') : mime,
      ext: extFromUrl(info.url),
      width: info.width || undefined,
      height: info.height || undefined,
      size: info.size || null,
    }];

    const seen = new Set();
    for (const d of page.videoinfo?.[0]?.derivatives || []) {
      if (!d.src || d.src === info.url) continue;
      const dm = cleanMime(d.type);
      const key = d.transcodekey || `${d.height}-${dm}`;
      if (seen.has(key) || !(dm.startsWith('video/') || dm.startsWith('audio/'))) continue;
      seen.add(key);
      const container = dm.split('/')[1]?.toUpperCase().replace('MPEG', 'MP3');
      formats.push({
        label: [isVideo ? heightLabel(d.height) : '', container].filter(Boolean).join(' · '),
        url: d.src,
        mime: dm,
        width: d.width || undefined,
        height: d.height || undefined,
        size: null,
      });
    }

    const license = stripHtml(meta.LicenseShortName?.value);
    const author = stripHtml(meta.Artist?.value);
    return {
      title,
      author: author || undefined,
      license: license || undefined,
      items: [{
        title,
        thumbnail: isAudio ? null : (page.imageinfo?.[0]?.thumburl || (isVideo ? null : info.url)),
        duration: page.videoinfo?.[0]?.duration || undefined,
        kind: isAudio ? 'audio' : undefined,
        formats,
      }],
    };
  },
};
