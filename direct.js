// Direct file links – any public http(s) URL that serves an image, GIF, video
// or audio file directly (e.g. https://example.com/photo.jpg).
// Web pages are not scraped; they get an honest "not supported" message.

import { MediaError, cleanMime, isMediaMime, extFromUrl, mimeFromExt, shortTitle } from '../util.js';
import { safeFetch } from '../net.js';

function fileNameFromUrl(url) {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop() || '';
    return decodeURIComponent(last).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ');
  } catch {
    return '';
  }
}

export default {
  id: 'direct',
  name: 'Direct file links',
  kinds: ['.jpg .png .gif .webp', '.mp4 .webm', '.mp3 .wav'],
  setup: 'Works without a key.',
  match: () => true,
  configured: () => true,

  async resolve(u) {
    let res;
    let finalUrl;
    ({ res, finalUrl } = await safeFetch(u.href, { method: 'HEAD' }));
    if (res.status === 405 || res.status === 403 || res.status === 501) {
      // Some servers refuse HEAD – ask for one byte instead.
      ({ res, finalUrl } = await safeFetch(u.href, { headers: { Range: 'bytes=0-0' } }));
      res.body?.cancel().catch(() => {});
    }
    if (res.status === 404 || res.status === 410) {
      throw new MediaError('NOT_FOUND', 'Nothing was found at this link. It may have been moved or deleted.', 404);
    }
    if (res.status === 401 || res.status === 403) {
      throw new MediaError('NOT_PERMITTED', 'This file requires a sign-in or isn’t public, so it can’t be downloaded.', 403);
    }
    if (!res.ok && res.status !== 206) {
      throw new MediaError('UPSTREAM', `The website answered with an error (${res.status}).`, 502);
    }

    let mime = cleanMime(res.headers.get('content-type'));
    if (!isMediaMime(mime) && (mime === 'application/octet-stream' || !mime)) {
      mime = mimeFromExt(extFromUrl(finalUrl)) || mime;
    }
    if (!isMediaMime(mime)) {
      throw new MediaError(
        'UNSUPPORTED',
        'This link opens a web page, not a media file. MediaEase supports the platforms listed below and direct links to image, video or audio files.',
        422,
      );
    }

    const range = res.headers.get('content-range');
    const size = Number(range ? range.split('/')[1] : res.headers.get('content-length')) || null;
    const title = shortTitle(fileNameFromUrl(finalUrl)) || 'Media file';
    return {
      title,
      items: [{
        title,
        thumbnail: mime.startsWith('image/') ? finalUrl : null,
        formats: [{ label: 'Original', url: finalUrl, mime, size }],
      }],
    };
  },
};
