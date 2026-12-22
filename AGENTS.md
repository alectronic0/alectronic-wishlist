# alectronic-wishlist

Static gift and wishlist site for gift.alec.today (GitHub Pages, custom domain via `CNAME`). Plain HTML, CSS and vanilla JS, no bundler.

## Stack
- Node 20, puppeteer (only dependency) for sync, prerender and tests.
- Data in `js/content.js` (`window.SITE_CONTENT`), rendered client-side by `js/app.js`.

## Layout
- `*.html`: one page per category. Catalogue pages are empty shells (`<main id="catalogue" data-page="...">`); `js/app.js` builds them from per-page configs in its `CATALOGUES` map. Page IDs must stay unique because `app.js` branches on element presence.
- `js/content.js`: data store. Valid JS, not JSON (assignment prefix and `//` comments), so strip both before parsing elsewhere.
- `js/cookie.js`: consent and analytics setup, included in every page head.
- `scripts/sync/<source>.js`: pull external lists into `data/sources/<source>.json`; `scripts/sync/cdp.js` drives a Chrome tab for sources that need a signed-in session.
- `scripts/build_content.js`: merges snapshots plus `data/overrides.json` into `content.js`. Add/update only, never deletes, idempotent; `--dry-run` previews.
- `scripts/test_pages.js`, `test_links.js`, `check_links.js`, `find_images.js`, `prerender.js`.
- `css/style.css`, self-hosted fonts in `css/fonts/`, local logos in `img/`.

## Commands
- `npm install`
- `npm run build`: books plan, then merge snapshots into `content.js`.
- `npm run sync`: all sources then build. Individual sources: `npm run sync:<name>` (see `package.json`).
- `npm test`: puppeteer plus a local server over every root page.
- `npm run test:links`: fails only on 404/410; 202/403/429 count as unverified (bot walls).
- `node scripts/find_images.js --pages`: fill missing images from item pages.

## Deploy
Push to `main` runs `.github/workflows/deploy.yml` (prerender, minify, Lighthouse, Pages) and `test.yml`. Lighthouse also has its own workflow.

## Gotchas
- External services are the source of truth. Do not hand-edit synced sections of `content.js`; run sync or build. Hand-entered sections (grooming, consumables, clothing sizes, misc, some junk categories) are edited directly.
- `index.html` must stay the unrendered source: CI prerenders it. Never run `npm run prerender` locally, as it overwrites `index.html`.
- Only take product IDs and image URLs from a scraped snapshot or a real page; invented ASINs and image IDs were 404s before.
- Title matching in the build uses word overlap, not substrings; substring matching caused wrong merges.
- Same SKU listed twice is a duplicate, not two items.
- Bot-walled hosts (Amazon, lego.com, IGDB, Pokemon Center) return 403/429 to curl; do not treat as dead.
- Sync scripts that need a signed-in session expect an automation Chrome on a DevTools port.
- When checking CSS changes over CDP, disable the cache or a stale `style.css` is served.
- No lockfile is tracked (`package-lock.json` is gitignored); CI uses `npm install`.
- `home` in `content.js` is hand-edited and public: no amounts, prices paid, order numbers, security devices, network kit or true floor plan. `kit` lists only products Alec owns for certain, with the shop, year and public product ID; `fits` lists extras that suit them. The house drawing is deliberately not the real layout.

## Conventions
- Dark theme, fluid full-width card grid; no max-width cap.
- Fonts self-hosted, no third-party font requests.
- Keep inline scripts out of HTML; page logic lives in `js/app.js`.
