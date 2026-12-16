// Pinterest – official API v5 (GET /v5/pins/{id}).
// Returns only Pins the configured token is allowed to read.

import { MediaError, fetchJson, shortTitle, extFromUrl, mimeFromExt } from '../util.js';
import { safeFetch } from '../net.js';

const HOST = /(^|\.)pinterest\.[a-z.]{2,}$/i;
const SHORT = /(^|\.)pin\.it$/i;

function largestImage(images) {
  return Object.values(images || {})
    .filter(i => i && i.url)
    .sort((a, b) => (b.width || 0) - (a.width || 0))[0] || null;
}

function imageItem(images, title, index) {
  const img = largestImage(images);
  if (!img) return null;
  const ext = extFromUrl(img.url) || 'jpg';
  const mime = mimeFromExt(ext) || 'image/jpeg';
  return {
    title: index != null ? `${title} (${index + 1})` : title,
    thumbnail: img.url,
    formats: [{ label: 'Original', url: img.url, mime, ext, width: img.width, height: img.height }],
  };
}

function videoItem(media, title, index) {
  if (!media.video_url) return null;
  return {
    title: index != null ? `${title} (${index + 1})` : title,
    thumbnail: media.cover_image_url,
    duration: media.duration ? media.duration / 1000 : undefined,
    formats: [{
      label: media.height ? `${media.height}p` : 'Original',
      url: media.video_url,
      mime: 'video/mp4', ext: 'mp4',
      width: media.width, height: media.height,
    }],
  };
}

export default {
  id: 'pinterest',
  name: 'Pinterest',
  kinds: ['Images', 'GIFs', 'Videos'],
  setup: 'Add PINTEREST_ACCESS_TOKEN (API v5, pins:read).',
  match: u => HOST.test(u.hostname) || SHORT.test(u.hostname),
  configured: () => Boolean(process.env.PINTEREST_ACCESS_TOKEN),

  async resolve(u) {
    let target = u;
    if (SHORT.test(u.hostname)) {
      const { res, finalUrl } = await safeFetch(u.href, { method: 'HEAD' });
      res.body?.cancel().catch(() => {});
      target = new URL(finalUrl);
    }
    const id = target.pathname.match(/\/pin\/(?:[^/]*--)?(\d+)/)?.[1];
    if (!id) {
      throw new MediaError('INVALID_URL', 'This Pinterest link doesn’t point to a single Pin. Open the Pin and copy its link.', 400);
    }
    if (!this.configured()) {
      throw new MediaError('NOT_CONFIGURED', 'Pinterest downloads need a Pinterest API token. Add PINTEREST_ACCESS_TOKEN to the server’s .env file.', 503);
    }

    const pin = await fetchJson(`https://api.pinterest.com/v5/pins/${id}`, {
      headers: { Authorization: `Bearer ${process.env.PINTEREST_ACCESS_TOKEN}` },
      onError: status => {
        if (status === 401) return new MediaError('NOT_CONFIGURED', 'The Pinterest token was rejected. It may have expired – generate a new one.', 503);
        if (status === 403 || status === 404) return new MediaError('NOT_PERMITTED', 'Pinterest’s API didn’t share this Pin with your account. It may be private, deleted, or outside what your token can read.', 403);
        if (status === 429) return new MediaError('RATE_LIMITED', 'Pinterest is limiting requests right now. Try again in a minute.', 429);
        return null;
      },
    });

    const title = shortTitle(pin.title || pin.description) || `Pin ${id}`;
    const media = pin.media || {};
    const items = [];

    if (media.media_type === 'video') {
      items.push(videoItem(media, title));
    } else if (Array.isArray(media.items)) {
      media.items.forEach((m, i) => {
        items.push(m.item_type === 'video' || m.video_url ? videoItem(m, title, i) : imageItem(m.images, title, i));
      });
    } else {
      items.push(imageItem(media.images, title));
    }

    const ok = items.filter(Boolean);
    if (!ok.length) {
      throw new MediaError('NOT_PERMITTED', 'Pinterest didn’t provide a downloadable file for this Pin.', 403);
    }
    return { title, author: pin.board_owner?.username, items: ok };
  },
};
