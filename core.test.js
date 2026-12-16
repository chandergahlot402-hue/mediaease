import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseInputUrl } from '../server.js';
import { providerFor } from '../src/providers/index.js';
import { parseWikiLink } from '../src/providers/wikimedia.js';
import { isPrivateIp } from '../src/net.js';
import { buildFileName, kindFromMime, completeFormat } from '../src/util.js';

const pid = s => providerFor(parseInputUrl(s)).id;

test('detects the platform for common link shapes', () => {
  assert.equal(pid('https://www.pinterest.com/pin/123456789012345678/'), 'pinterest');
  assert.equal(pid('https://in.pinterest.com/pin/some-title--123456/'), 'pinterest');
  assert.equal(pid('https://pin.it/abc123'), 'pinterest');
  assert.equal(pid('https://www.instagram.com/reel/C1a2b3c4D5e/'), 'instagram');
  assert.equal(pid('instagram.com/p/ABCDEF/'), 'instagram');
  assert.equal(pid('https://m.facebook.com/watch/?v=10153231379946729'), 'facebook');
  assert.equal(pid('https://fb.watch/abcd/'), 'facebook');
  assert.equal(pid('https://vimeo.com/76979871'), 'vimeo');
  assert.equal(pid('https://commons.wikimedia.org/wiki/File:Example.jpg'), 'wikimedia');
  assert.equal(pid('https://youtu.be/dQw4w9WgXcQ'), 'unsupported');
  assert.equal(pid('https://x.com/user/status/1'), 'unsupported');
  assert.equal(pid('https://example.com/cat.png'), 'direct');
});

test('rejects invalid input', () => {
  for (const bad of ['', 'hello', 'javascript:alert(1)', 'ftp://example.com/a.jpg', 'http://localhost']) {
    assert.throws(() => parseInputUrl(bad), e => e.code === 'INVALID_URL', bad);
  }
});

test('parses Wikimedia links', () => {
  assert.deepEqual(parseWikiLink(new URL('https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_4K.webm')),
    { apiHost: 'commons.wikimedia.org', file: 'Big Buck Bunny 4K.webm' });
  assert.deepEqual(parseWikiLink(new URL('https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/640px-Example.jpg')),
    { apiHost: 'commons.wikimedia.org', file: 'Example.jpg' });
  assert.deepEqual(parseWikiLink(new URL('https://en.wikipedia.org/wiki/Cat#/media/File:Cat_poster_1.jpg')),
    { apiHost: 'en.wikipedia.org', file: 'Cat poster 1.jpg' });
  assert.deepEqual(parseWikiLink(new URL('https://en.m.wikipedia.org/wiki/File:Foo%20bar.png')),
    { apiHost: 'en.wikipedia.org', file: 'Foo bar.png' });
  assert.equal(parseWikiLink(new URL('https://en.wikipedia.org/wiki/Cat')), null);
});

test('blocks private and local addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0']) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '151.101.1.69', '2606:4700::1111']) assert.equal(isPrivateIp(ip), false, ip);
});

test('builds safe filenames and formats', () => {
  assert.equal(buildFileName('pinterest', 'Café  <script> Ideas!', '720p', 'mp4'), 'pinterest-cafe-script-ideas-720p.mp4');
  assert.equal(buildFileName('direct', '', '', 'jpg'), 'direct.jpg');
  assert.equal(kindFromMime('image/gif'), 'gif');
  assert.equal(kindFromMime('video/webm; codecs="vp9"'), 'video');
  assert.deepEqual(completeFormat({ label: 'x', url: 'https://a.b/c.webp' }).mime, 'image/webp');
});
