// Vimeo – official API. Vimeo returns download renditions (360p, 720p, 1080p…)
// only for your own videos or when the creator has enabled downloads.

import { MediaError, fetchJson, shortTitle } from '../util.js';

const HOST = /(^|\.)vimeo\.com$/i;

export default {
  id: 'vimeo',
  name: 'Vimeo',
  kinds: ['Videos with downloads enabled'],
  setup: 'Add VIMEO_ACCESS_TOKEN (scopes: private, video_files).',
  match: u => HOST.test(u.hostname),
  configured: () => Boolean(process.env.VIMEO_ACCESS_TOKEN),

  async resolve(u) {
    const id = u.pathname.match(/(?:^|\/)(?:video\/)?(\d{5,})(?:\/|$)/)?.[1];
    if (!id) {
      throw new MediaError('INVALID_URL', 'This Vimeo link doesn’t point to a single video.', 400);
    }
    if (!this.configured()) {
      throw new MediaError('NOT_CONFIGURED', 'Vimeo downloads need a Vimeo API token. Add VIMEO_ACCESS_TOKEN to the server’s .env file.', 503);
    }

    const v = await fetchJson(
      `https://api.vimeo.com/videos/${id}?fields=name,user.name,duration,width,height,pictures.sizes,download`,
      {
        headers: { Authorization: `bearer ${process.env.VIMEO_ACCESS_TOKEN}`, Accept: 'application/vnd.vimeo.*+json;version=3.4' },
        onError: status => {
          if (status === 401) return new MediaError('NOT_CONFIGURED', 'The Vimeo token was rejected.', 503);
          if (status === 403 || status === 404) return new MediaError('NOT_PERMITTED', 'Vimeo didn’t share this video with your token. It may be private or deleted.', 403);
          if (status === 429) return new MediaError('RATE_LIMITED', 'Vimeo is limiting requests right now.', 429);
          return null;
        },
      },
    );

    const files = (v.download || []).filter(d => d.link);
    if (!files.length) {
      throw new MediaError('NOT_PERMITTED', 'The creator hasn’t enabled downloads for this Vimeo video, so it can’t be saved.', 403);
    }
    const thumb = (v.pictures?.sizes || []).sort((a, b) => b.width - a.width)[0]?.link;
    const title = shortTitle(v.name) || `Vimeo video ${id}`;
    return {
      title,
      author: v.user?.name,
      items: [{
        title,
        thumbnail: thumb,
        duration: v.duration,
        formats: files.map(d => ({
          label: d.rendition && d.rendition !== 'source' ? d.rendition : d.quality === 'source' ? 'Original' : (d.public_name || `${d.height}p`),
          url: d.link,
          mime: d.type || 'video/mp4',
          width: d.width, height: d.height,
          size: d.size || null,
        })),
      }],
    };
  },
};
