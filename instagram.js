// Instagram – Instagram API with Instagram Login (graph.instagram.com).
// The API only exposes media of the account that authorised the token, so a
// link is matched against that account's own posts. Other accounts' posts are
// reported as not permitted instead of being scraped.

import { MediaError, fetchJson, shortTitle } from '../util.js';

const HOST = /(^|\.)(instagram\.com|instagr\.am)$/i;
const FIELDS = 'id,caption,media_type,media_url,permalink,thumbnail_url,timestamp,username,children{media_type,media_url,thumbnail_url}';

function shortcodeOf(u) {
  return u.pathname.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)?.[1] || null;
}

function toItem(m, title) {
  if (!m.media_url) return null; // e.g. media withheld for copyright reasons
  const isVideo = m.media_type === 'VIDEO';
  return {
    title,
    thumbnail: isVideo ? m.thumbnail_url : m.media_url,
    formats: [{
      label: 'Original',
      url: m.media_url,
      mime: isVideo ? 'video/mp4' : 'image/jpeg',
      ext: isVideo ? 'mp4' : 'jpg',
    }],
  };
}

export default {
  id: 'instagram',
  name: 'Instagram',
  kinds: ['Your posts', 'Your Reels', 'Images'],
  setup: 'Add INSTAGRAM_ACCESS_TOKEN for your Business or Creator account.',
  match: u => HOST.test(u.hostname),
  configured: () => Boolean(process.env.INSTAGRAM_ACCESS_TOKEN),

  async resolve(u) {
    const code = shortcodeOf(u);
    if (!code) {
      throw new MediaError('INVALID_URL', 'This Instagram link isn’t a post or Reel. Open the post, tap ⋯ → Copy link, and paste that.', 400);
    }
    if (!this.configured()) {
      throw new MediaError('NOT_CONFIGURED', 'Instagram downloads need your Instagram access token. Add INSTAGRAM_ACCESS_TOKEN to the server’s .env file.', 503);
    }

    const token = process.env.INSTAGRAM_ACCESS_TOKEN;
    const maxPages = Number(process.env.INSTAGRAM_MAX_PAGES) || 10;
    const onError = status => {
      if (status === 400 || status === 401 || status === 190) return new MediaError('NOT_CONFIGURED', 'The Instagram token was rejected. It may have expired – refresh it in your Meta app.', 503);
      if (status === 429) return new MediaError('RATE_LIMITED', 'Instagram is limiting requests right now. Try again shortly.', 429);
      return null;
    };

    let next = `https://graph.instagram.com/me/media?fields=${encodeURIComponent(FIELDS)}&limit=50&access_token=${encodeURIComponent(token)}`;
    let found = null;
    for (let page = 0; next && page < maxPages && !found; page++) {
      const data = await fetchJson(next, { onError });
      found = (data.data || []).find(m => m.permalink && shortcodeOf(new URL(m.permalink)) === code);
      next = data.paging?.next || null;
    }

    if (!found) {
      throw new MediaError(
        'NOT_PERMITTED',
        'This post isn’t from the connected Instagram account. Instagram’s API only lets apps download media from the account that authorised them, so MediaEase can’t save other people’s posts.',
        403,
      );
    }

    const title = shortTitle(found.caption) || `Instagram post by @${found.username || 'you'}`;
    const items = found.media_type === 'CAROUSEL_ALBUM'
      ? (found.children?.data || []).map((c, i) => toItem(c, `${title} (${i + 1})`))
      : [toItem(found, title)];

    const ok = items.filter(Boolean);
    if (!ok.length) {
      throw new MediaError('NOT_PERMITTED', 'Instagram didn’t provide a file for this post (it may contain copyrighted audio or be restricted).', 403);
    }
    return { title, author: found.username ? `@${found.username}` : undefined, items: ok };
  },
};
