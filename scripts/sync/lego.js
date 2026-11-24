#!/usr/bin/env node

/**
 * LEGO Wishlist Sync
 *
 * LEGO.com is the source of truth: the order history and My Collection (registered sets) for owned
 * sets, then every wish list on the account for wanted ones. All of it needs a signed-in session, so
 * it is read from the automation Chrome over CDP.
 *
 * Owned sets that are still on a LEGO.com wish list are reported. With --prune they are removed from
 * the list on LEGO.com too (the only write this script makes); sets in overrides.lego.gifted never
 * count as owned.
 *
 * Usage:
 *   node scripts/sync/lego.js [--prune]
 */

const fs = require('fs');
const path = require('path');
const { evalInNewTab, withTab, sleep } = require('./cdp');

// Lists are found on the signed-in overview, then read through their guest (shareable) links, which
// are also what the gift site links to. A list only shows to guests once sharing is turned on.
const LISTS_URL = 'https://www.lego.com/en-gb/member/wishlist';
const GUEST_URL = id => `https://www.lego.com/en-gb/guest/wishlist/${id}`;
const MEMBER_URL = id => `${LISTS_URL}/${id}`;
const OVERRIDES_FILE = path.join(__dirname, '..', '..', 'data', 'overrides.json');
const PRUNE = process.argv.includes('--prune');
const COLLECTION_URL = 'https://www.lego.com/en-gb/member/collections';
const ORDERS_URL = 'https://www.lego.com/en-gb/member/orders';
const OUTPUT_FILE = path.join(__dirname, '..', '..', 'data', 'sources', 'lego.json');
const LOAD_WAIT_MS = 12000;

// Off-screen cards are not laid out, so innerText is empty for them: read text nodes instead.
// Scoped to the list that follows the wishlist heading; a "recommended" carousel sits below it.
const PAGE_SCRIPT = `(async () => {
  window.scrollTo(0, document.body.scrollHeight);
  await new Promise(resolve => setTimeout(resolve, 2500));
  const list = document.querySelector('main ul:has(a[href*="/product/"])');
  const items = [...list.children].map(card => {
    const link = card.querySelector('a[href*="/product/"]');
    const texts = [];
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent.trim();
      if (text) { texts.push(text); }
    }
    const img = card.querySelector('img[src*="/cdn/cs/set/assets/"]');
    return { href: link ? link.getAttribute('href') : '', img: img ? img.src : '', texts };
  }).filter(item => item.href);
  return JSON.stringify({ items });
})()`;

const LISTS_SCRIPT = `(() => {
  const lists = [...document.querySelectorAll('main a[href*="/member/wishlist/"]')]
    .map(link => ({ text: link.innerText.trim(), id: link.getAttribute('href').split('?')[0].split('/').pop() }))
    .map(link => ({ ...link, match: link.text.match(/^(.*) \\((\\d+)\\)$/) }))
    .filter(link => link.match)
    .map(link => ({ id: link.id, name: link.match[1].trim(), count: Number(link.match[2]) }));
  return JSON.stringify([...new Map(lists.map(list => [list.id, list])).values()]);
})()`;

// Clicks the card's own "Remove from wish list" button; returns whether the card was found
const REMOVE_SCRIPT = id => `(() => {
  const link = [...document.querySelectorAll('main a[href*="/product/"]')].find(a => /-${id}(\\?|$)/.test(a.href));
  let card = link;
  for (let depth = 0; card && depth < 8; depth++) {
    card = card.parentElement;
    if (card && card.querySelector('button[aria-label="Remove from wish list"]')) { break; }
  }
  const button = card && card.querySelector('button[aria-label="Remove from wish list"]');
  if (!button) { return JSON.stringify(false); }
  button.click();
  return JSON.stringify(true);
})()`;

const COLLECTION_SCRIPT = `(() => {
  const count = document.body.innerText.match(/(\\d+)\\nSets/);
  const sets = [...document.querySelectorAll('li[class*="collectionCard"] button')].map(card => {
    const img = card.querySelector('img');
    const added = card.textContent.match(/Added: (.*)$/);
    return { name: img.alt, img: img.src.split('?')[0], added: added ? added[1].trim() : '' };
  });
  return JSON.stringify({ expected: count ? Number(count[1]) : 0, sets });
})()`;

const ORDER_LIST_SCRIPT = `(async () => {
  for (let page = 0; page < 20; page++) {
    const more = [...document.querySelectorAll('button')].find(button => /Load More/i.test(button.textContent));
    if (!more) { break; }
    more.scrollIntoView();
    more.click();
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  const links = [...document.querySelectorAll('a[href*="/member/orders/details/"]')].map(link => link.getAttribute('href'));
  return JSON.stringify([...new Set(links)]);
})()`;

// Only line items are read: the page also shows delivery and billing addresses, and the
// snapshot is published with the site, so order dates are left out too.
const ORDER_SCRIPT = `(() => {
  const main = document.querySelector('main') || document.body;
  const text = main.innerText || '';
  const dateMatch = text.match(/(?:Order date|Ordered on|Date placed|Date):?\\s*([A-Za-z0-9, ]+?)(?:\\n|$)/i);
  const orderDate = dateMatch ? dateMatch[1].trim() : '';

  const items = [...main.querySelectorAll('img[src*="/cdn/cs/set/assets/"]')]
    .filter(img => img.closest('a[href*="/product/"]'))
    .map(img => ({ name: img.alt, img: img.src.split('?')[0], href: img.closest('a').getAttribute('href') }));
  return JSON.stringify({ orderDate, items });
})()`;

const STATUSES = ['Retired Product', 'Out of stock', 'Back order', 'Coming Soon', 'Pre-order', 'Retiring soon'];

function parseItem(raw) {
  const slug = raw.href.split('?')[0].split('/product/')[1];
  // Each price appears twice: once visible, once for screen readers
  const prices = [...new Set(raw.texts.filter(text => /^£[\d,.]+$/.test(text)))];
  const name = raw.texts.find(text => text.length > 3 && !/^[£\d+.\-−%x ]/.test(text) && !/^(Exclusives|New|Retiring soon|Add to Bag|Hard to find)$/.test(text)
    && !STATUSES.includes(text) && !/Points$/.test(text));
  return {
    id: slug.split('-').pop(),
    name: name || slug,
    price: prices[0] || '',
    salePrice: prices[1] || '',
    status: STATUSES.filter(status => raw.texts.includes(status)).join(' / '),
    img: raw.img.split('?')[0],
    url: `https://www.lego.com/en-gb/product/${slug}`
  };
}

// Box-art filenames look like "LEGO_75244_Box1_v29.png" or "bltb9806cd998b56321-72154_Box1_v29.png":
// the set number is the run of digits right before "_Box", not the first digits in the name
function setNumber(filename) {
  const match = filename.match(/(\d{4,7})_box/i);
  return match ? match[1] : '';
}

async function readCollection() {
  const page = await evalInNewTab(COLLECTION_URL, COLLECTION_SCRIPT, LOAD_WAIT_MS);
  if (page.sets.length !== page.expected) {
    throw new Error(`collection: parsed ${page.sets.length} sets but the page says ${page.expected}, snapshot not written`);
  }
  return page.sets.map(set => ({ id: setNumber(set.img.split('/').pop()), ...set }));
}

async function readOrders() {
  const links = await evalInNewTab(ORDERS_URL, ORDER_LIST_SCRIPT, LOAD_WAIT_MS);
  const orders = [];
  for (const link of links) {
    const order = await evalInNewTab(`https://www.lego.com${link}`, ORDER_SCRIPT, LOAD_WAIT_MS);
    orders.push({
      orderDate: order.orderDate,
      items: order.items.map(item => {
        const slug = item.href.split('?')[0].split('/product/')[1];
        return {
          id: slug.split('-').pop(),
          name: item.name,
          img: item.img,
          url: `https://www.lego.com/en-gb/product/${slug}`,
          orderDate: order.orderDate
        };
      })
    });
  }
  return orders;
}

async function readLists() {
  const lists = await evalInNewTab(LISTS_URL, LISTS_SCRIPT, LOAD_WAIT_MS);
  if (lists.length === 0) {
    throw new Error('wish lists: none found on the overview (signed out?), snapshot not written');
  }
  return lists;
}

async function readWishlist(list) {
  const page = await evalInNewTab(GUEST_URL(list.id), PAGE_SCRIPT, LOAD_WAIT_MS);
  // The guest page lists the wish list first and a "recommended" carousel after it
  const items = page.items.slice(0, list.count).map(parseItem).map(item => ({ ...item, list: list.name }));
  if (items.length !== list.count) {
    throw new Error(`${list.name}: parsed ${items.length} items but the overview says ${list.count} (sharing off?), snapshot not written`);
  }
  return items;
}

function ownedIds(collection, orders) {
  const gifted = new Set(JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf8')).lego.gifted.map(String));
  const owned = [...collection, ...orders.flatMap(order => order.items)].map(set => set.id);
  return new Set(owned.filter(id => !gifted.has(id)));
}

async function prune(stale, lists) {
  const removed = new Set();
  for (const list of lists) {
    const here = stale.filter(item => item.list === list.name);
    if (here.length === 0) {
      continue;
    }
    await withTab(MEMBER_URL(list.id), async evalHere => {
      for (const item of here) {
        if (await evalHere(REMOVE_SCRIPT(item.id))) {
          removed.add(`${list.name}:${item.id}`);
          console.log(`[LegoSync] removed from ${list.name}: ${item.id} ${item.name}`);
        }
        await sleep(3000);
      }
    }, LOAD_WAIT_MS);
  }
  return removed;
}

async function main() {
  const collection = await readCollection();
  const orders = await readOrders();
  const owned = ownedIds(collection, orders);
  const lists = await readLists();
  let items = [];
  for (const list of lists) {
    items.push(...await readWishlist(list));
  }
  const stale = items.filter(item => owned.has(item.id));
  for (const item of stale) {
    console.log(`[LegoSync] owned but still on "${item.list}": ${item.id} ${item.name}${PRUNE ? '' : ' (run with --prune to remove)'}`);
  }
  if (PRUNE && stale.length) {
    const removed = await prune(stale, lists);
    items = items.filter(item => !removed.has(`${item.list}:${item.id}`));
  }
  console.log(`[LegoSync] ${items.length} wanted across ${lists.length} lists, ${collection.length} registered sets, ${orders.length} orders`);
  const listInfo = lists.map(list => ({ name: list.name, url: GUEST_URL(list.id) }));
  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify({ scrapedAt: new Date().toISOString(), urls: listInfo.map(list => list.url), lists: listInfo, wishlist: items, collection, orders }, null, 2) + '\n');
  console.log(`[LegoSync] Wrote ${OUTPUT_FILE}`);
}

main().catch(err => {
  console.error(`[LegoSync] ${err.message.split('\n')[0]}`);
  process.exit(1);
});
