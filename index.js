// Provider registry. Order matters: the first provider whose match() accepts the
// URL handles it; "direct" is the catch-all and must stay last.

import pinterest from './pinterest.js';
import instagram from './instagram.js';
import facebook from './facebook.js';
import vimeo from './vimeo.js';
import wikimedia from './wikimedia.js';
import unsupported from './unsupported.js';
import direct from './direct.js';

export const providers = [pinterest, instagram, facebook, vimeo, wikimedia, unsupported, direct];

export function providerFor(url) {
  return providers.find(p => p.match(url));
}

export function publicProviders() {
  return providers.filter(p => !p.hidden).map(p => ({
    id: p.id,
    name: p.name,
    kinds: p.kinds,
    configured: p.configured(),
    setup: p.setup,
  }));
}
