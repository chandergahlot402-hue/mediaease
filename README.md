# MediaEase – All-in-One Media Downloader

Paste a link, see a preview, pick a quality, download. MediaEase only uses **official APIs and permitted
methods**. When a platform doesn't allow a download, the user is told why. It never shows a fake button.

- No dependencies. You only need **Node.js 18.17 or newer**.
- One server (`server.js`) plus one page (`public/index.html`).

## Quick start

```bash
cp .env.example .env      # add tokens for the platforms you want (optional)
npm start                 # → http://localhost:3000
npm test                  # unit tests
```

Wikimedia Commons and direct file links work straight away. The other platforms show **Needs setup** until
you add their token.

## What each platform supports

| Platform | How | What can be downloaded |
|---|---|---|
| **Pinterest** | Pinterest API v5 `GET /v5/pins/{id}` | Images (largest size), GIFs and videos for Pins your token can read. Short `pin.it` links work too. |
| **Instagram** | Instagram API with Instagram Login (`graph.instagram.com/me/media`) | Posts, Reels and carousels **from the account that authorised the token** (Business or Creator). Other people's posts get a clear "not permitted" message, because Instagram's API doesn't share them. |
| **Facebook** | Graph API | Videos (`source`) and photos (largest image) your token can read: Pages you manage, or public Page content if Meta approved *Page Public Content Access*. |
| **Vimeo** | Vimeo API `GET /videos/{id}` | Every rendition Vimeo offers (360p, 540p, 720p, 1080p, Original…), only for your own videos or when the creator enabled downloads. |
| **Wikimedia Commons / Wikipedia** | MediaWiki API (open) | Original images, plus videos with every transcode (240p–2160p, WebM/MP4) and audio. The licence and author are shown so the user can credit them. |
| **Direct file links** | HEAD request | Any public URL that serves an image, GIF, video or audio file. Web pages aren't scraped. |
| YouTube, TikTok, X, Snapchat, Threads, LinkedIn | — | Recognised and declined, with a pointer to the platform's own download feature. |

Video quality buttons only list renditions that actually exist. Nothing like 360p/720p/1080p is made up.

### Getting tokens

- **Pinterest:** create an app at developers.pinterest.com and generate a user access token with `pins:read`.
- **Instagram:** in a Meta developer app, add *Instagram API with Instagram Login*. Then generate a long-lived
  token for your Business/Creator account (`instagram_business_basic`). Long-lived tokens last 60 days, so
  refresh them before they expire.
- **Facebook:** in a Meta developer app, get a Page access token for a Page you manage.
- **Vimeo:** at developer.vimeo.com, create an app and a personal access token with `private` and `video_files`.

## How it works

```
Browser ── POST /api/resolve {url} ──▶ server ── detect platform ─▶ provider (official API)
   ▲                                     │
   │   preview + formats + /api/file/<token> links (tokens expire after 1 hour)
   └──── GET /api/file/<token> ◀─────────┘  streams the file with a proper filename
```

- **Validation:** only full http(s) links are accepted, and they are checked on both the client and the server.
- **Safe proxy:** downloads go through `/api/file/<token>`. Tokens map only to URLs the server resolved
  itself, so the endpoint can't be used to fetch arbitrary addresses. Every hop, redirects included, is
  checked against private and local IP ranges to block SSRF.
- **Rate limiting:** 30 link checks per minute per IP.
- **History:** kept in the user's browser (`localStorage`). "Download again" re-checks the source first,
  so items that were deleted or made private show an explanation instead of failing silently.
- **Bookmarklet:** `http://localhost:3000/?url=<link>` opens the app and checks that link right away.

## Project layout

```
server.js                 HTTP server, routes, file proxy
public/index.html         the whole web app (HTML, CSS, JS)
src/util.js               errors, MIME helpers, filenames
src/net.js                SSRF-safe fetch and size probing
src/store.js              short-lived download tokens
src/providers/*.js        one file per platform; add new ones in index.js
test/core.test.js         unit tests
```

### Adding a platform

Create `src/providers/<name>.js` that exports `{ id, name, kinds, setup, match(url), configured(), resolve(url) }`.
`resolve` returns `{ title, author?, license?, items: [{ title, thumbnail, duration?, formats: [{ label, url, mime, width?, height?, size? }] }] }`
or throws a `MediaError`. Then register it in `src/providers/index.js`, above `direct`.

Only add a platform if it has an official API or permitted download method.

## Deploying

The app runs anywhere that runs Node, such as Render, Railway, Fly.io or a VPS behind nginx. Set the same
environment variables there. On a public deployment, put it behind HTTPS. Behind a proxy, also read
`X-Forwarded-For` for rate limiting (see `rateLimited` in `server.js`).

## Responsible use

Download only media you own, have permission to use, or that is openly licensed. MediaEase never bypasses
private accounts, sign-ins, DRM or other technical protections. It is not affiliated with Pinterest, Meta,
Vimeo or Wikimedia.
