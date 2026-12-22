#!/usr/bin/env node

/**
 * Content Builder
 *
 * Merges the source snapshots in data/sources/ into js/content.js.
 * It only adds and updates: anything on the site that a source no longer lists is
 * reported, never deleted, so a blocked scrape cannot wipe the wishlist.
 *
 * Usage:
 *   node scripts/build_content.js            # write js/content.js
 *   node scripts/build_content.js --dry-run  # report only
 */

const fs = require('fs');
const path = require('path');
const { TITLE_MATCH, titleWords, titleOverlap, goodreadsTitle, goodreadsAuthor } = require('./lib/titles');

const ROOT = path.join(__dirname, '..');
const CONTENT_FILE = path.join(ROOT, 'js', 'content.js');
const AMAZON_FILE = path.join(ROOT, 'data', 'sources', 'amazon.json');
const GOODREADS_FILE = path.join(ROOT, 'data', 'sources', 'goodreads.json');
const BOOKS_MASTER_FILE = path.join(ROOT, 'data', 'books_master.json');
const GOODREADS_META_FILE = path.join(ROOT, 'data', 'goodreads_meta.json');
const BOOKS_SERIES_FILE = path.join(ROOT, 'data', 'books_series.json');
const BOOKS_TYPES_FILE = path.join(ROOT, 'data', 'books_types.json');
const WATERSTONES_LIST_URL = 'https://www.waterstones.com/booklist/55345240/80769e14ecd51a4';
const NINTENDO_FILE = path.join(ROOT, 'data', 'sources', 'nintendo.json');
const LEGO_FILE = path.join(ROOT, 'data', 'sources', 'lego.json');
const BGG_FILE = path.join(ROOT, 'data', 'sources', 'bgg.json');
const IGDB_FILE = path.join(ROOT, 'data', 'sources', 'igdb.json');
const SHOP_FILE = path.join(ROOT, 'data', 'shop_items.json');
const ETSY_FILE = path.join(ROOT, 'data', 'sources', 'etsy.json');
const AMAZON_ORDERS_FILE = path.join(ROOT, 'data', 'sources', 'amazon_orders.json');
const POKEMON_FILE = path.join(ROOT, 'data', 'sources', 'pokemon_center.json');
const OVERRIDES_FILE = path.join(ROOT, 'data', 'overrides.json');
const CONTENT_PREFIX = 'window.SITE_CONTENT = ';
const AMAZON_DP = 'https://www.amazon.co.uk/dp/';
const TITLE_MAX = 70;

function safeLoadJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    return fallback;
  }
}
const IGDB_OWNED_LISTS = {
  'steam': { platform: 'pc', badge: 'Steam' },
  'nintendo-switch-1-and-2': { platform: 'switch', badge: 'Nintendo Switch' },
  'nintendo-wii-u': { platform: 'wii_wiiu', badge: 'Nintendo Wii U' },
  'nintendo-wii': { platform: 'wii_wiiu', badge: 'Nintendo Wii' },
  'nintendo-gamecube': { platform: 'gamecube', badge: 'Nintendo GameCube' },
  'nintendo-64': { platform: 'n64', badge: 'Nintendo 64' },
  'nintendo-3ds': { platform: '3ds', badge: 'Nintendo 3DS' },
  'nintendo-ds': { platform: 'ds', badge: 'Nintendo DS' },
  'game-boy-advance': { platform: 'gba', badge: 'Game Boy Advance' },
  'game-boy-and-game-boy-colour': { platform: 'gb_gbc', badge: 'Game Boy & Game Boy Colour' },
  'nintendo-snes': { platform: 'snes', badge: 'Nintendo SNES' },
  'nintendo-nes': { platform: 'nes', badge: 'Nintendo NES' }
};
const IGDB_WISHLIST = { list: 'steam-wishlist', platform: 'pc', badge: 'Steam Wishlist' };

const report = [];

function loadContent() {
  global.window = {};
  require(CONTENT_FILE);
  return global.window.SITE_CONTENT;
}

function saveContent(content) {
  // content.js is kept ASCII-only so re-serialising leaves untouched lines byte-identical
  const json = JSON.stringify(content, null, 2)
    .replace(/[\u0080-￿]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  fs.writeFileSync(CONTENT_FILE, `${CONTENT_PREFIX}${json};\n`);
}

function asinOf(url) {
  const match = (url || '').match(/\/dp\/([A-Z0-9]{10})/i);
  return match ? match[1] : null;
}

function formatPrice(price) {
  if (price === null) {
    return '';
  }
  return `£${price.toFixed(2)}`;
}

function isAmazonImage(url) {
  return (url || '').includes('m.media-amazon.com');
}

function syncBoardgameLink(target, item) {
  target.asin = item.asin;
  target.amazonUrl = item.url;
}

function syncBoardgames(content, list, overrides) {
  const wishlist = content.boardgames.wishlist;
  content.boardgames.amazonWishlistUrl = list.url;

  for (const item of list.items) {
    const mapping = overrides.amazon[item.asin];
    if (!mapping) {
      wishlist.push({ name: item.title, asin: item.asin, img: item.img, amazonUrl: item.url });
      report.push(`boardgames: NEW unmapped item added with raw Amazon title — ${item.asin} ${item.title}`);
      continue;
    }
    const game = wishlist.find(entry => entry.name === mapping.game);
    if (!game) {
      report.push(`boardgames: override points at missing game "${mapping.game}" (${item.asin})`);
      continue;
    }
    if (!mapping.expansion) {
      syncBoardgameLink(game, item);
      if (item.img && (!game.img || isAmazonImage(game.img))) {
        game.img = item.img;
      }
      continue;
    }
    const expansion = (game.expansions || []).find(entry => entry.name === mapping.expansion);
    if (!expansion) {
      report.push(`boardgames: override points at missing expansion "${mapping.expansion}" (${item.asin})`);
      continue;
    }
    syncBoardgameLink(expansion, item);
  }

  const listed = new Set(list.items.map(item => item.asin));
  for (const game of wishlist) {
    const asin = game.asin || asinOf(game.amazonUrl);
    if (!listed.has(asin)) {
      report.push(`boardgames: site-only wishlist game (not on Amazon list) — ${game.name}`);
    }
  }
}

function movePurchasedBoardgames(content, purchased) {
  const { wishlist, owned } = content.boardgames;
  for (const [name, extra] of Object.entries(purchased)) {
    const index = wishlist.findIndex(entry => entry.name === name);
    if (index === -1) {
      continue;
    }
    const [game] = wishlist.splice(index, 1);
    owned.push({ ...game, ...extra });
    report.push(`boardgames: moved to owned — ${name}`);
  }
}

function matchSeries(item, overrides) {
  const legendaryVol = overrides.legendaryEditions.volumes[item.asin];
  if (legendaryVol) {
    return { def: overrides.legendaryEditions, vol: legendaryVol };
  }
  for (const def of overrides.series) {
    const match = item.title.match(new RegExp(def.match, 'i'));
    if (match) {
      return { def, vol: Number(match[1]) };
    }
  }
  return null;
}

function upsertVolume(content, def, vol, item) {
  let series = content.books.manga.find(entry => entry.series === def.series);
  if (!series) {
    series = { series: def.series, author: def.author, notes: def.notes || '', img: '', wishlistUrl: '', volumes: [] };
    content.books.manga.push(series);
  }
  let volume = series.volumes.find(entry => entry.vol === vol);
  if (!volume) {
    volume = { vol, status: 'wanted' };
    series.volumes.push(volume);
  }
  if (volume.status === 'owned') {
    report.push(`books: still on Amazon wishlist but marked owned — ${def.series} vol ${vol}`);
    return series;
  }
  volume.img = item.img;
  volume.amazon = item.url;
  volume.price = formatPrice(item.price);
  return series;
}

function parseByline(byline) {
  const match = byline.match(/^by (.*?)\s*\(([^)]*)\)?$/);
  if (!match) {
    return { author: '', format: '' };
  }
  return { author: match[1].split(',')[0].trim(), format: match[2].trim() };
}

function shortTitle(title) {
  let short = title.split(' | ')[0].replace(/\s*\([^)]*\)?\s*$/, '');
  while (short.length > TITLE_MAX && short.includes(':')) {
    short = short.slice(0, short.lastIndexOf(':')).trim();
  }
  return short;
}

function bookName(item, author) {
  const title = shortTitle(item.title);
  if (!author) {
    return title;
  }
  return `${title} (${author})`;
}

function bookCategory(item, overrides, fallback) {
  for (const rule of overrides.categories) {
    if (new RegExp(rule.match, 'i').test(item.title)) {
      return rule.category;
    }
  }
  return fallback;
}

function upsertBook(content, item, overrides) {
  const { author, format } = parseByline(item.byline);
  const fields = {
    name: bookName(item, author),
    // Everything on the Amazon book list that is not manga or a game guide is a cookbook
    category: bookCategory(item, overrides, overrides.amazonCategory),
    status: 'wanted',
    badge: format,
    img: item.img,
    url: item.url,
    price: formatPrice(item.price),
    asin: item.asin
  };
  // Still on the Amazon wishlist, but Alec already has it
  if (overrides.owned[item.asin]) {
    fields.status = 'owned';
    fields.price = '';
  }
  const existing = content.books.normal.find(entry => (entry.asin || asinOf(entry.url)) === item.asin);
  if (existing) {
    Object.assign(existing, fields);
    return;
  }
  content.books.normal.push(fields);
}

function syncBooks(content, list, overrides) {
  content.books.amazonWishlistUrl = list.url;
  // Earlier entries linked to the wishlist page instead of a product; the snapshot replaces them
  content.books.normal = content.books.normal.filter(entry => !(entry.url || '').includes('/hz/wishlist/'));

  const touched = new Set();
  for (const item of list.items) {
    const hit = matchSeries(item, overrides);
    if (!hit) {
      upsertBook(content, item, overrides);
      continue;
    }
    touched.add(upsertVolume(content, hit.def, hit.vol, item));
  }

  const listed = new Set(list.items.map(item => item.asin));
  for (const series of content.books.manga) {
    series.volumes.sort((a, b) => a.vol - b.vol);
    if (touched.has(series)) {
      const cover = series.volumes.find(volume => volume.img);
      series.img = cover ? cover.img : '';
      series.wishlistUrl = list.url;
    }
    const siteOnly = series.volumes
      .filter(volume => volume.status === 'wanted' && !listed.has(asinOf(volume.amazon)))
      .map(volume => volume.vol);
    if (siteOnly.length > 0) {
      report.push(`books: wanted on site but not on Amazon list — ${series.series} vols ${siteOnly.join(', ')}`);
    }
  }
  for (const book of content.books.normal) {
    if (book.status !== 'wanted') {
      continue;
    }
    if (!listed.has(book.asin || asinOf(book.url))) {
      report.push(`books: wanted on site but not on Amazon list — ${book.name}`);
    }
  }
  for (const title of Object.values(overrides.owned)) {
    report.push(`books: owned but still on the Amazon wishlist — ${title}`);
  }
}

function gameKey(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function gameCard(game, target) {
  return { name: game.name, badge: target.badge, img: game.img, platform: target.platform, url: game.url };
}

function syncOwnedGames(content, lists, overrides) {
  // Explicit corrections: cards listed here are known duplicates of another card on the same platform
  content.videogames.owned = content.videogames.owned.filter(entry =>
    !overrides.duplicates.some(duplicate => duplicate.platform === entry.platform && duplicate.name === entry.name));
  const owned = content.videogames.owned;
  for (const [slug, target] of Object.entries(IGDB_OWNED_LISTS)) {
    const games = lists[slug].games;
    for (const game of games) {
      const onPlatform = owned.filter(entry => entry.platform === target.platform);
      // The IGDB list holds a different edition from the cartridge actually owned
      const same = overrides.sameGame.find(entry => entry.platform === target.platform && entry.listed === game.url);
      if (same && onPlatform.some(entry => entry.url === same.actual)) {
        continue;
      }
      const existing = onPlatform.find(entry => entry.url === game.url)
        || onPlatform.find(entry => gameKey(entry.name) === gameKey(game.name));
      if (!existing) {
        owned.push(gameCard(game, target));
        continue;
      }
      // Hand-entered cards often point at a regional or DLC variant; IGDB's list entry wins
      existing.url = game.url;
      existing.img = game.img || existing.img;
    }
  }

  for (const platform of new Set(Object.values(IGDB_OWNED_LISTS).map(target => target.platform))) {
    const listed = Object.entries(IGDB_OWNED_LISTS)
      .filter(([, target]) => target.platform === platform)
      .flatMap(([slug]) => lists[slug].games.map(game => game.url))
      .concat(overrides.sameGame.filter(entry => entry.platform === platform).map(entry => entry.actual));
    const siteOnly = owned.filter(entry => entry.platform === platform && !listed.includes(entry.url));
    if (siteOnly.length === 0) {
      continue;
    }
    if (listed.length === 0) {
      report.push(`videogames: ${platform} has ${siteOnly.length} games on site but its IGDB list is empty`);
      continue;
    }
    report.push(`videogames: on site but not on IGDB (${platform}) — ${siteOnly.map(entry => entry.name).join('; ')}`);
  }
}

function syncGames(content, igdb, overrides) {
  syncOwnedGames(content, igdb.lists, overrides);
  const wishlist = igdb.lists[IGDB_WISHLIST.list];
  content.videogames.wishlistUrl = wishlist.url;
  content.videogames.wishlist = wishlist.games.map(game => gameCard(game, IGDB_WISHLIST));
  const ownedUrls = new Set(content.videogames.owned
    .filter(entry => entry.platform === IGDB_WISHLIST.platform)
    .map(entry => entry.url));
  for (const game of content.videogames.wishlist) {
    if (ownedUrls.has(game.url)) {
      report.push(`videogames: on the wishlist but already owned — ${game.name}`);
    }
  }
}

// Best candidate above the overlap threshold; Jaccard breaks ties between near-identical product names
function closestByTitle(entries, words) {
  let best = null;
  let bestScore = 0;
  for (const entry of entries) {
    const entryWords = titleWords(entry.name);
    if (titleOverlap(words, entryWords) < TITLE_MATCH) {
      continue;
    }
    const shared = [...words].filter(word => entryWords.has(word)).length;
    const score = shared / (words.size + entryWords.size - shared);
    if (score > bestScore) {
      best = entry;
      bestScore = score;
    }
  }
  return best;
}

function findSiteBook(books, book) {
  const title = goodreadsTitle(book);
  const full = titleWords(title.split(/[(\[]/)[0]);
  const short = titleWords(title.split(/[:?(\[]| - /)[0]);
  return books.find(entry => {
    if (entry.asin && [book.isbn, book.asin].includes(entry.asin)) {
      return true;
    }
    // Cards created from Goodreads are matched by id only, or two volumes would fold into one
    if (entry.goodreadsId) {
      return false;
    }
    const name = titleWords(entry.name.split(' (')[0]);
    if (name.size < 2 && full.size < 2) {
      return [...name][0] === [...full][0];
    }
    if (titleOverlap(full, name) >= TITLE_MATCH) {
      return true;
    }
    return short.size > 2 && titleOverlap(short, name) >= TITLE_MATCH;
  });
}

function syncGoodreadsShelf(content, books, status, overrides) {
  for (const book of books) {
    const title = goodreadsTitle(book);
    const hit = matchSeries({ asin: book.isbn, title }, overrides);
    if (hit && status === 'owned') {
      const series = content.books.manga.find(entry => entry.series === hit.def.series);
      const volume = series && series.volumes.find(entry => entry.vol === hit.vol);
      if (volume) {
        volume.status = 'owned';
        volume.goodreads = book.url;
        volume.img = volume.img || book.img;
        continue;
      }
    }
    const existing = findSiteBook(content.books.normal, book);
    if (existing) {
      if (existing.status !== status) {
        report.push(`books: Goodreads says ${status}, site says ${existing.status} — ${existing.name}`);
      }
      existing.goodreads = book.url;
      existing.img = existing.img || book.img;
      continue;
    }
    const item = { title, asin: book.isbn || book.asin };
    content.books.normal.push({
      name: `${shortTitle(title)} (${goodreadsAuthor(book)})`,
      category: bookCategory(item, overrides, overrides.defaultCategory),
      status,
      img: book.img,
      url: book.url,
      goodreads: book.url,
      goodreadsId: book.id
    });
  }
}

function syncGoodreads(content, goodreads, overrides) {
  content.books.goodreadsUrl = goodreads.url;
  // Rebuilt each run so a renamed or re-shelved book does not leave a stale card behind
  content.books.normal = content.books.normal.filter(entry => !entry.goodreadsId);
  syncGoodreadsShelf(content, goodreads.shelves['my-bookcase'], 'owned', overrides);
  syncGoodreadsShelf(content, goodreads.shelves['my-wishlist'], 'wanted', overrides);
}

// The books page renders the merged master list (scripts/books_merge.js); books.normal and books.manga
// stay as the hand-entered evidence the merge reads back in
const LIBRARY_LINKS = [
  ['goodreads', (source, url) => source.startsWith('goodreads:') || (source === 'manual' && url.includes('goodreads.com/'))],
  ['amazon', source => source === 'amazon'],
  ['waterstones', source => source === 'waterstones' || source === 'fill'],
  ['play', source => source.startsWith('play')]
];

function libraryLinks(sources) {
  const links = {};
  for (const [name, test] of LIBRARY_LINKS) {
    const hit = Object.entries(sources).find(([source, entry]) => entry.url && test(source, entry.url));
    if (hit) {
      links[name] = hit[1].url;
    }
  }
  return links;
}

// Checked in order, so Zelda manga lands under Zelda and a business novel under CS rather than fiction
const BOOK_TYPE_RULES = [
  { type: 'Zelda', title: /zelda|hyrule/i },
  { type: 'Video games', title: /game boy|prima|pok[eé]mon|nintendo|minecraft|official guide|strategy guide|video game/i, genres: ['video-games', 'gaming'] },
  { type: 'Manga', title: /\bmanga\b|vol\. ?\d/i, genres: ['manga', 'graphic-novels', 'comics', 'manhwa', 'light-novel'] },
  { type: 'Cookbooks', title: /cook|recipe|kitchen|baking|pasta|preserve|dessert|cocktail|pastry|patisserie|flavour|food/i, genres: ['cookbooks', 'cooking', 'food'] },
  { type: 'Computer Science & Business', title: /programming|software|computer|devops|developer|python|javascript|arduino|scrum|product|business|startup|\bit\b/i, genres: ['programming', 'computer-science', 'technology', 'business', 'productivity', 'leadership', 'entrepreneurship', 'management', 'software', 'coding', 'design'] },
  { type: 'Fiction, Fantasy & Sci-fi', title: /court of|mythos|mythology|dragon|wizard/i, genres: ['fantasy', 'science-fiction', 'science-fiction-fantasy', 'dystopia', 'magic', 'mythology', 'fiction'] },
  { type: 'Non-fiction', title: /phrasebook|history|guide to/i, genres: ['nonfiction', 'history', 'science', 'psychology', 'self-help', 'travel', 'philosophy', 'art'] }
];

// data/books_types.json is the hand-reviewed answer, by exact title first and then by series
function bookType(book, genres, types) {
  const manual = (types.series || {})[book.series] || (types.titles || {})[book.title] || types.default;
  if (manual) {
    return manual;
  }
  const text = `${book.title} ${book.series}`;
  const byTitle = rule => rule.title.test(text);
  const byGenre = rule => (rule.genres || []).some(genre => genres.includes(genre));
  // Zelda and video-game books are known by name; genres decide the rest, titles only as a fallback
  const named = BOOK_TYPE_RULES.slice(0, 2).find(byTitle);
  const rule = named || BOOK_TYPE_RULES.find(byGenre) || BOOK_TYPE_RULES.find(byTitle);
  return rule ? rule.type : 'Misc';
}

function goodreadsGenres(sources, meta) {
  const ids = Object.entries(sources).filter(([source]) => source.startsWith('goodreads:') || source === 'series').flatMap(([, entry]) => entry.refs);
  return [...new Set(ids.flatMap(id => (meta[id] && meta[id].genres) || []))];
}

function syncLibrary(content, master, { meta, series, types }) {
  content.books.waterstonesUrl = WATERSTONES_LIST_URL;
  content.books.seriesNotes = series.notes || {};
  content.books.library = master.books.map(book => ({
    title: book.title,
    author: book.author,
    series: book.series,
    seriesNo: book.seriesNo,
    status: book.status,
    preordered: book.preordered,
    formats: book.formats,
    wants: book.wants,
    audiobook: book.audiobook,
    type: bookType(book, goodreadsGenres(book.sources, meta), types),
    img: book.img,
    links: libraryLinks(book.sources)
  }));
}

function legoTheme(id, overrides) {
  return overrides.themes[id] || overrides.defaultTheme;
}

function syncLegoOwned(content, lego, overrides) {
  // Gifted sets are the one case where a card is removed: the override is an explicit instruction
  content.lego.owned = content.lego.owned.filter(entry => !overrides.gifted.includes(String(entry.id)));
  const owned = content.lego.owned;
  const bought = lego.orders.flatMap(order => order.items).filter(item => !overrides.gifted.includes(item.id));
  for (const set of [...lego.collection, ...bought]) {
    const existing = owned.find(entry => String(entry.id) === set.id);
    if (existing) {
      existing.img = existing.img || set.img;
      continue;
    }
    // A set that was on the wishlist keeps the theme and shop link it had there
    const wished = content.lego.wishlist.find(entry => String(entry.id) === set.id) || {};
    const card = { id: set.id, name: set.name, img: set.img, theme: wished.theme || legoTheme(set.id, overrides) };
    const url = set.url || wished.url;
    if (url) {
      card.url = url;
    }
    owned.push(card);
    report.push(`lego: added to owned — ${set.id} ${set.name}`);
  }
}

function syncLegoWishlist(content, lego, overrides) {
  const ownedIds = new Set(content.lego.owned.map(entry => String(entry.id)));
  const listedIds = new Set(lego.wishlist.map(item => item.id));
  for (const entry of content.lego.wishlist) {
    if (!listedIds.has(String(entry.id))) {
      report.push(`lego: on site wishlist but not on LEGO.com wishlist — ${entry.id} ${entry.name}`);
    }
  }
  const siteOnly = content.lego.wishlist.filter(entry => !listedIds.has(String(entry.id)) && !ownedIds.has(String(entry.id)));
  const synced = [];
  for (const item of lego.wishlist) {
    if (ownedIds.has(item.id)) {
      report.push(`lego: bought but still on LEGO.com wishlist — ${item.id} ${item.name}`);
      continue;
    }
    const existing = content.lego.wishlist.find(entry => String(entry.id) === item.id) || {};
    const card = {
      id: item.id,
      name: item.name,
      price: item.salePrice || item.price,
      status: item.status,
      img: item.img,
      url: item.url,
      theme: existing.theme || legoTheme(item.id, overrides)
    };
    if (!card.status) {
      delete card.status;
    }
    synced.push(card);
  }
  content.lego.wishlist = [...synced, ...siteOnly];
}

function syncLego(content, lego, overrides) {
  content.lego.wishlistUrls = lego.urls;
  if (lego.lists) {
    content.lego.wishlistLists = lego.lists;
  }
  delete content.lego.officialWishlistUrl;
  syncLegoOwned(content, lego, overrides);
  syncLegoWishlist(content, lego, overrides);
}

function reportBgg(content, bgg) {
  const { owned, wishlist } = content.boardgames;
  const siteIds = new Map();
  for (const [games, isOwned] of [[owned, true], [wishlist, false]]) {
    for (const game of games) {
      siteIds.set(String(game.bggId), isOwned);
      for (const expansion of game.expansions || []) {
        siteIds.set(String(expansion.bggId), isOwned);
      }
    }
  }
  content.boardgames.bggUrl = bgg.url;
  content.boardgames.geekGroupUrl = 'https://geekgroup.app/users/alectronic0/collection';
  const covers = new Map([...bgg.items.map(item => [item.id, item.img]), ...Object.entries(bgg.extraCovers || {})]);
  for (const game of [...owned, ...wishlist]) {
    game.img = game.img || covers.get(String(game.bggId)) || '';
  }
  for (const item of bgg.items) {
    if (!siteIds.has(item.id)) {
      report.push(`boardgames: on BGG but not on site — ${item.name} (${item.id})`);
      continue;
    }
    if (siteIds.get(item.id) !== item.owned) {
      report.push(`boardgames: BGG says ${item.owned ? 'owned' : 'not owned'}, site says ${item.owned ? 'wanted' : 'owned'} — ${item.name}`);
    }
  }
}

function upsertJunkCategory(content, category) {
  const categories = content.junk.categories;
  const index = categories.findIndex(entry => entry.id === category.id);
  if (index === -1) {
    categories.push(category);
    return;
  }
  categories[index] = category;
}

function syncKitchen(content, list) {
  upsertJunkCategory(content, {
    id: 'amazon-kitchen',
    name: 'Kitchen Wishlist \ud83c\udf73',
    icon: '\ud83c\udf73',
    description: `Synced from the Amazon "${list.name}" wishlist.`,
    url: list.url,
    items: list.items.map(item => ({
      id: item.asin,
      name: shortTitle(item.title),
      theme: 'Kitchen',
      price: formatPrice(item.price),
      img: item.img,
      url: item.url,
      notes: item.byline
    }))
  });
}

function getNintendoGroup(item) {
  const n = (item.name || '').toLowerCase();
  const u = (item.url || '').toLowerCase();
  if (/pok[eé]mon|pikachu|eevee|gengar|snorlax|charizard|wand company|luxury ball|level ball|ball by/i.test(n) || /pokemoncenter/i.test(u)) return 'pokemon';
  if (/zelda|link|triforce|hylian|sheikah|ganon|korok|rupee|hyrule|secret stone|heart container/i.test(n)) return 'zelda';
  if (/pikmin|olimar|bulborb/i.test(n)) return 'pikmin';
  if (/metroid|samus/i.test(n)) return 'metroid';
  if (/mario|luigi|peach|bowser|yoshi|toad|donkey kong|wario|koopa|boo\b|spiny|goomba|super star|1-up|mushroom|fire flower/i.test(n)) return 'mario';
  return 'other';
}

function syncNintendo(content, nintendo, zeldaOverrides, removedFromJunk) {
  content.junk.categories = (content.junk.categories || []).filter(cat => cat.id !== 'nintendo-store');

  content.nintendo = {
    title: 'Nintendo & Pokémon \ud83c\udf44',
    lede: 'Official merchandise from Nintendo Store UK and Pokémon Center UK.',
    url: nintendo.url,
    groups: [
      { key: 'pokemon', label: 'Pokémon' },
      { key: 'mario', label: 'Super Mario & Yoshi' },
      { key: 'pikmin', label: 'Pikmin' },
      { key: 'metroid', label: 'Metroid' },
      { key: 'zelda', label: 'The Legend of Zelda' },
      { key: 'other', label: 'Other' }
    ],
    wishlist: nintendo.wishlist.filter(item => !removedFromJunk.includes(item.name)).map(item => ({
      id: item.id,
      name: item.name,
      price: item.price,
      status: item.status || '',
      img: item.img,
      url: item.url || nintendo.url,
      group: getNintendoGroup(item)
    }))
  };

  if (!content.index.collectionHubs.some(hub => hub.href === 'nintendo.html')) {
    const zeldaIdx = content.index.collectionHubs.findIndex(hub => hub.href === 'zelda.html');
    const hubEntry = {
      href: 'nintendo.html',
      icon: '\ud83c\udf44',
      title: 'Nintendo & Pokémon',
      badge: `${content.nintendo.wishlist.length} Items`,
      notes: 'Official Pop-Up Store gear, Die-Cast replicas, plush toys, and home goods.'
    };
    if (zeldaIdx !== -1) {
      content.index.collectionHubs.splice(zeldaIdx + 1, 0, hubEntry);
    } else {
      content.index.collectionHubs.push(hubEntry);
    }
  }

  // Items Alec asked to take off the Zelda page stay off, even while the store wishlist still has them
  const removed = zeldaOverrides.removed.map(name => ({ name }));
  content.zelda.wishlist = content.zelda.wishlist.filter(entry => !zeldaOverrides.removed.includes(entry.name));
  const { owned, wishlist } = content.zelda;
  for (const item of nintendo.wishlist.filter(entry => /zelda/i.test(entry.name))) {
    const words = titleWords(item.name);
    if (closestByTitle(removed, words)) {
      continue;
    }
    // Wishlist first: owned TotK-edition hardware shares most words with the 40th-anniversary items
    const existing = closestByTitle(wishlist, words);
    if (existing) {
      existing.price = item.price;
      existing.img = item.img;
      existing.url = item.url || existing.url;
      continue;
    }
    if (closestByTitle(owned, words)) {
      report.push(`zelda: on the Nintendo wishlist but already owned — ${item.name}`);
      continue;
    }
    wishlist.push({ name: item.name, price: item.price, url: item.url || nintendo.url, img: item.img });
  }
}

function syncShop(content, shop) {
  const items = Object.values(shop.collections || {}).flat().concat(shop.saved || []);
  upsertJunkCategory(content, {
    id: 'shop-app-stuff',
    name: 'Shop.app Saved \ud83d\udecd\ufe0f',
    icon: '\ud83d\udecd\ufe0f',
    description: 'Synced from Shop.app collections and saved items.',
    items: items.map(item => ({
      id: item.id,
      name: item.name,
      theme: item.merchant,
      price: item.price,
      img: item.img,
      url: item.url,
      dateAdded: item.dateAdded || '',
      orderDate: item.orderDate || '',
      notes: item.notes
    }))
  });
}

function syncEtsy(content, etsy) {
  if (!etsy || !etsy.items || etsy.items.length === 0) return;
  upsertJunkCategory(content, {
    id: 'etsy-favourites',
    name: 'Etsy Favourites \ud83c\udfa8',
    icon: '\ud83c\udfa8',
    description: 'Synced from Etsy favourites over CDP.',
    url: etsy.url,
    items: etsy.items.map(item => ({
      id: item.id,
      name: item.name,
      theme: item.shopName || 'Etsy',
      price: item.price,
      img: item.img,
      url: item.url,
      dateAdded: item.dateAdded || '',
      notes: item.shopName ? `From ${item.shopName}` : ''
    }))
  });
}

function reconcileManualItems(content, sources) {
  const allOrders = [];
  // Shop.app orders
  if (sources.shop && sources.shop.orders) {
    for (const o of sources.shop.orders) {
      allOrders.push({
        name: o.name || o.title,
        merchant: o.merchant || '',
        orderDate: o.orderDate || o.date,
        price: o.price,
        url: o.url,
        img: o.img,
        source: 'Shop.app'
      });
    }
  }
  // Amazon orders
  if (sources.amazonOrders && sources.amazonOrders.orders) {
    for (const o of sources.amazonOrders.orders) {
      for (const item of (o.items || [])) {
        allOrders.push({
          name: item.title,
          merchant: 'Amazon',
          orderDate: o.orderPlaced || o.orderDate,
          price: o.total,
          url: item.url,
          img: item.img,
          source: 'Amazon'
        });
      }
    }
  }
  // Nintendo orders
  if (sources.nintendo && sources.nintendo.orders) {
    for (const o of sources.nintendo.orders) {
      for (const item of (o.items || [])) {
        allOrders.push({
          name: item.name,
          merchant: 'My Nintendo Store',
          orderDate: o.orderDate,
          url: item.url,
          img: item.img,
          source: 'Nintendo'
        });
      }
    }
  }
  // Pokémon Center orders
  if (sources.pokemon && sources.pokemon.orders) {
    for (const o of sources.pokemon.orders) {
      for (const item of (o.items || [])) {
        allOrders.push({
          name: item.name,
          merchant: 'Pokémon Center UK',
          orderDate: o.orderDate,
          url: item.url,
          img: item.img,
          source: 'Pokémon Center'
        });
      }
    }
  }
  // LEGO orders
  if (sources.lego && sources.lego.orders) {
    for (const o of sources.lego.orders) {
      for (const item of (o.items || [])) {
        allOrders.push({
          name: item.name,
          merchant: 'LEGO',
          orderDate: item.orderDate || o.orderDate,
          url: item.url,
          img: item.img,
          source: 'LEGO'
        });
      }
    }
  }

  if (allOrders.length === 0) return;

  const sectionsToCheck = [
    { name: 'grooming', list: content.grooming ? content.grooming.items : [] },
    { name: 'consumables', list: content.consumables ? content.consumables.items : [] },
    { name: 'home', list: content.home ? content.home.inventory : [] },
    { name: 'clothing', list: content.clothing ? content.clothing.inventory : [] },
    { name: 'zelda.owned', list: content.zelda ? content.zelda.owned : [] },
    { name: 'boardgames.owned', list: content.boardgames ? content.boardgames.owned : [] }
  ];

  for (const { name: sectionName, list } of sectionsToCheck) {
    for (const item of (list || [])) {
      if (!item.name) continue;
      const itemWords = titleWords(item.name);
      if (itemWords.size === 0) continue;

      let bestMatch = null;
      let bestScore = 0;

      for (const order of allOrders) {
        if (!order.name) continue;
        const orderWords = titleWords(order.name);
        if (orderWords.size === 0) continue;

        const overlap = titleOverlap(itemWords, orderWords);
        const brandMatch = (order.merchant && item.name.toLowerCase().includes(order.merchant.toLowerCase()))
          || (item.brand && order.name.toLowerCase().includes(item.brand.toLowerCase()));
        const threshold = brandMatch ? 0.45 : 0.70;

        if (overlap >= threshold && overlap > bestScore) {
          bestScore = overlap;
          bestMatch = order;
        }
      }

      if (bestMatch) {
        item.validated = true;
        item.source = 'automated';
        if (bestMatch.orderDate && !item.orderDate) {
          item.orderDate = bestMatch.orderDate;
        }
        if (bestMatch.img && (!item.img || isAmazonImage(item.img))) {
          item.img = bestMatch.img;
        }
        // Shop.app's generic orders page needs Alec's login, so it is no use as a link
        const publicUrl = bestMatch.url && !bestMatch.url.includes('shop.app/orders');
        if (publicUrl && !item.url) {
          item.url = bestMatch.url;
        }
        report.push(`reconciliation: validated "${item.name}" (${sectionName}) via ${bestMatch.source} order on ${bestMatch.orderDate || 'automated sync'}`);
      }
    }
  }
}

function syncHubBadges(content) {
  const lego = content.index.collectionHubs.find(hub => hub.href === 'lego.html');
  if (lego) {
    lego.badge = `${content.lego.owned.length} Sets`;
  }
  const nintendo = content.index.collectionHubs.find(hub => hub.href === 'nintendo.html');
  if (nintendo && content.nintendo) {
    nintendo.badge = `${content.nintendo.wishlist.length} Items`;
  }
}

// Everything except the "last updated" date, so the date only moves when real content does
function contentWithoutDate(content) {
  return JSON.stringify({ ...content, meta: { ...content.meta, updatedAt: null } });
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const content = loadContent();
  const before = contentWithoutDate(content);
  const amazon = JSON.parse(fs.readFileSync(AMAZON_FILE, 'utf8'));
  const overrides = JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf8'));
  const lego = JSON.parse(fs.readFileSync(LEGO_FILE, 'utf8'));
  const nintendo = JSON.parse(fs.readFileSync(NINTENDO_FILE, 'utf8'));
  const shop = safeLoadJson(SHOP_FILE, { collections: {}, saved: [], orders: [] });
  const etsy = safeLoadJson(ETSY_FILE);
  const amazonOrders = safeLoadJson(AMAZON_ORDERS_FILE);
  const pokemon = safeLoadJson(POKEMON_FILE);

  movePurchasedBoardgames(content, overrides.boardgames.purchased);
  syncBoardgames(content, amazon.lists.boardgames, overrides.boardgames);
  syncBooks(content, amazon.lists.books, overrides.books);
  syncKitchen(content, amazon.lists.kitchen);
  syncGames(content, JSON.parse(fs.readFileSync(IGDB_FILE, 'utf8')), overrides.videogames);
  syncNintendo(content, nintendo, overrides.zelda, overrides.nintendo.removed);
  syncGoodreads(content, JSON.parse(fs.readFileSync(GOODREADS_FILE, 'utf8')), overrides.books);
  const booksMaster = safeLoadJson(BOOKS_MASTER_FILE);
  if (booksMaster) {
    syncLibrary(content, booksMaster, {
      meta: safeLoadJson(GOODREADS_META_FILE, {}),
      series: safeLoadJson(BOOKS_SERIES_FILE, {}),
      types: safeLoadJson(BOOKS_TYPES_FILE, {})
    });
  }
  syncLego(content, lego, overrides.lego);
  reportBgg(content, JSON.parse(fs.readFileSync(BGG_FILE, 'utf8')));
  syncShop(content, shop);
  if (etsy) {
    syncEtsy(content, etsy);
  }
  reconcileManualItems(content, { shop, amazonOrders, nintendo, pokemon, lego });
  syncHubBadges(content);
  const changed = contentWithoutDate(content) !== before;
  if (changed) {
    content.meta.updatedAt = new Date().toISOString().slice(0, 10);
  }

  report.forEach(line => console.log(`[Build] ${line}`));
  if (dryRun) {
    console.log(`[Build] Content changed: ${changed ? `yes, updatedAt would be ${content.meta.updatedAt}` : 'no, updatedAt unchanged'}`);
    console.log('[Build] Dry run — js/content.js not written');
    return;
  }
  if (!changed) {
    console.log('[Build] No content change — js/content.js not written');
    return;
  }
  saveContent(content);
  console.log(`[Build] Wrote ${CONTENT_FILE}`);
}

main();
