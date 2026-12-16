// Platforms that have no official download API (or forbid downloading in their
// terms). They are recognised so users get a clear answer instead of a vague error.

import { MediaError } from '../util.js';

const PLATFORMS = [
  { re: /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i, name: 'YouTube', hint: 'Use the Download button in the YouTube app (YouTube Premium) or YouTube Studio for your own videos.' },
  { re: /(^|\.)tiktok\.com$/i, name: 'TikTok', hint: 'If the creator allows it, use “Save video” inside the TikTok app.' },
  { re: /(^|\.)(twitter\.com|x\.com)$/i, name: 'X (Twitter)', hint: 'To get your own media, request your data archive in X’s settings.' },
  { re: /(^|\.)snapchat\.com$/i, name: 'Snapchat', hint: 'Save your own Snaps from Memories in the Snapchat app.' },
  { re: /(^|\.)threads\.(net|com)$/i, name: 'Threads', hint: 'Download your own data from Threads’ account settings.' },
  { re: /(^|\.)linkedin\.com$/i, name: 'LinkedIn', hint: 'Request a copy of your own data in LinkedIn’s privacy settings.' },
];

export default {
  id: 'unsupported',
  name: 'Not supported',
  hidden: true,
  match: u => PLATFORMS.some(p => p.re.test(u.hostname)),
  configured: () => true,
  async resolve(u) {
    const p = PLATFORMS.find(x => x.re.test(u.hostname));
    throw new MediaError(
      'UNSUPPORTED',
      `${p.name} doesn’t offer an official way for apps to download its media, so MediaEase doesn’t support it. ${p.hint}`,
      422,
    );
  },
  platformName: u => PLATFORMS.find(x => x.re.test(u.hostname))?.name,
};
