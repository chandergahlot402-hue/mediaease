// Facebook – Graph API. Works for videos and photos the configured token may
// read (Pages you manage, or public Page content if Meta approved that access).

import { MediaError, fetchJson, shortTitle, extFromUrl, mimeFromExt } from '../util.js';
import { safeFetch } from '../net.js';

const HOST = /(^|\.)(facebook\.com|fb\.com|fb\.watch)$/i;

function objectId(u) {
  const p = u.pathname;
  const q = u.searchParams;
  return (
    p.match(/\/videos\/(?:[^/]+\/)*?(\d{5,})/)?.[1] ||
    p.match(/\/reel\/(\d{5,})/)?.[1] ||
    p.match(/\/photos\/[^/]+\/(\d{5,})/)?.[1] ||
    (p.startsWith('/watch') && q.get('v')) ||
    q.get('fbid') ||
    q.get('story_fbid') ||
    null
  );
}

export default {
  id: 'facebook',
  name: 'Facebook',
  kinds: ['Page videos', 'Page photos'],
  setup: 'Add FACEBOOK_ACCESS_TOKEN (a Page access token).',
  match: u => HOST.test(u.hostname),
  configured: () => Boolean(process.env.FACEBOOK_ACCESS_TOKEN),

  async resolve(u) {
    let target = u;
    if (/fb\.watch$/i.test(u.hostname) || u.pathname.startsWith('/share/')) {
      const { res, finalUrl } = await safeFetch(u.href, { method: 'HEAD' });
      res.body?.cancel().catch(() => {});
      target = new URL(finalUrl);
    }
    const id = objectId(target);
    if (!id || !/^\d+$/.test(id)) {
      throw new MediaError('INVALID_URL', 'MediaEase couldn’t find a video or photo ID in this Facebook link. Use the link of the video or photo itself.', 400);
    }
    if (!this.configured()) {
      throw new MediaError('NOT_CONFIGURED', 'Facebook downloads need a Graph API token. Add FACEBOOK_ACCESS_TOKEN to the server’s .env file.', 503);
    }

    const ver = process.env.FACEBOOK_GRAPH_VERSION || 'v21.0';
    const token = encodeURIComponent(process.env.FACEBOOK_ACCESS_TOKEN);
    const base = `https://graph.facebook.com/${ver}/${id}`;
    const denied = new MediaError('NOT_PERMITTED', 'Facebook’s API didn’t share this item with your token. It may be private, from a profile rather than a Page, or outside what your app is approved to access.', 403);

    // Try as a video first; a photo rejects the video fields with error code 100.
    let video = null;
    let fbError = null;
    await fetchJson(`${base}?fields=title,description,source,picture,length&access_token=${token}`, {
      onError: (status, body) => { fbError = body?.error; return new MediaError('SKIP', ''); },
    }).then(v => { video = v; }).catch(() => {});

    if (video) {
      if (!video.source) throw denied;
      const title = shortTitle(video.title || video.description) || `Facebook video ${id}`;
      return {
        title,
        items: [{
          title,
          thumbnail: video.picture,
          duration: video.length,
          formats: [{ label: 'Original', url: video.source, mime: 'video/mp4', ext: 'mp4' }],
        }],
      };
    }

    if (fbError && fbError.code === 190) {
      throw new MediaError('NOT_CONFIGURED', 'The Facebook token was rejected or has expired.', 503);
    }

    const photo = await fetchJson(`${base}?fields=name,images,width,height&access_token=${token}`, {
      onError: (status, body) => (body?.error?.code === 190
        ? new MediaError('NOT_CONFIGURED', 'The Facebook token was rejected or has expired.', 503)
        : denied),
    });
    const best = (photo.images || []).sort((a, b) => (b.width || 0) - (a.width || 0))[0];
    if (!best?.source) throw denied;
    const ext = extFromUrl(best.source) || 'jpg';
    const title = shortTitle(photo.name) || `Facebook photo ${id}`;
    return {
      title,
      items: [{
        title,
        thumbnail: best.source,
        formats: [{ label: 'Original', url: best.source, mime: mimeFromExt(ext) || 'image/jpeg', ext, width: best.width, height: best.height }],
      }],
    };
  },
};
