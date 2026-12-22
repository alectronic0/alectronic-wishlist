#!/usr/bin/env node

/**
 * Page test
 *
 * Serves the repo root over HTTP, opens every root *.html page in headless Chrome and checks:
 *   - no console errors or page errors (external-resource console errors are warnings)
 *   - no same-origin <img> that failed to load (external images are warnings)
 *   - header.site-nav links to every hub in SITE_CONTENT.index.collectionHubs
 *   - index.html has one .hub-card per hub
 *
 * Usage:
 *   node scripts/test_pages.js
 *
 * Chrome: CHROME_PATH, else /usr/bin/google-chrome-stable if present, else puppeteer's own Chrome (CI).
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const puppeteer = require('puppeteer');

const ROOT = path.join(__dirname, '..');
const CONTENT_FILE = path.join(ROOT, 'js', 'content.js');
const EXCLUDED_PAGES = [];
const DEFAULT_CHROME = '/usr/bin/google-chrome-stable';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain'
};

function loadHubs() {
  global.window = {};
  require(CONTENT_FILE);
  return global.window.SITE_CONTENT.index.collectionHubs;
}

// Browsers ask for /favicon.ico even when a page links an SVG icon
function staticPath(urlPath) {
  if (urlPath === '/') {
    return 'index.html';
  }
  if (urlPath === '/favicon.ico') {
    return 'favicon.svg';
  }
  return urlPath;
}

function startServer() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.join(ROOT, staticPath(urlPath));
    if (!file.startsWith(ROOT + path.sep)) {
      res.writeHead(404).end();
      return;
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function isExternal(url, origin) {
  if (!url) {
    return false;
  }
  return new URL(url).origin !== origin;
}

async function checkNav(page, hubs, failures) {
  const navHrefs = await page.$$eval('header.site-nav a[href]', links => links.map(link => link.getAttribute('href')));
  for (const hub of hubs) {
    if (!navHrefs.includes(hub.href)) {
      failures.push(`nav is missing link to ${hub.href}`);
    }
  }
}

async function checkHomepage(page, hubs, failures) {
  const cardHrefs = await page.$$eval('.hub-card', cards => cards.map(card => card.getAttribute('href')));
  if (cardHrefs.length !== hubs.length) {
    failures.push(`homepage has ${cardHrefs.length} hub cards, expected ${hubs.length}`);
  }
  for (const hub of hubs) {
    const count = cardHrefs.filter(href => href === hub.href).length;
    if (count !== 1) {
      failures.push(`homepage has ${count} hub cards for ${hub.href}, expected 1`);
    }
  }
}

async function checkHouse(page, failures) {
  const text = await page.$eval('main', main => main.innerText);
  if (!(await page.$('.room[aria-pressed="true"]'))) {
    failures.push('home page shows no selected room');
  }
  if (text.includes('£')) {
    failures.push('home page shows an amount of money, which must stay private');
  }
}

async function checkPage(browser, base, file, hubs) {
  const origin = new URL(base).origin;
  const failures = [];
  const warnings = [];
  const page = await browser.newPage();
  page.on('console', msg => {
    if (msg.type() !== 'error') {
      return;
    }
    const where = msg.location().url || '';
    if (isExternal(where, origin)) {
      warnings.push(`external console error: ${msg.text()}`);
      return;
    }
    failures.push(`console error: ${msg.text()}`);
  });
  page.on('pageerror', err => failures.push(`page error: ${err.message}`));
  page.on('response', res => {
    if (res.status() < 400 || isExternal(res.url(), origin)) {
      return;
    }
    failures.push(`HTTP ${res.status()} ${res.url()}`);
  });

  const response = await page.goto(`${base}/${file}`, { waitUntil: 'load', timeout: 60000 });
  if (!response || !response.ok()) {
    failures.push(`HTTP ${response ? response.status() : 'no response'}`);
  }

  const images = await page.$$eval('img', imgs => imgs
    .filter(img => img.complete && img.naturalWidth === 0)
    .map(img => img.getAttribute('src') || img.currentSrc));
  for (const src of images) {
    const url = new URL(src, page.url()).href;
    if (isExternal(url, origin)) {
      warnings.push(`external image did not load: ${url}`);
      continue;
    }
    failures.push(`broken image: ${url}`);
  }

  if (await page.$('header.site-nav')) {
    await checkNav(page, hubs, failures);
  }
  if (file === 'index.html') {
    await checkHomepage(page, hubs, failures);
  }
  if (file === 'home.html') {
    await checkHouse(page, failures);
  }
  await page.close();
  return { file, failures, warnings };
}

async function main() {
  const hubs = loadHubs();
  const pages = fs.readdirSync(ROOT)
    .filter(file => file.endsWith('.html'))
    .filter(file => !EXCLUDED_PAGES.includes(file))
    .sort();

  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const executablePath = process.env.CHROME_PATH || (fs.existsSync(DEFAULT_CHROME) ? DEFAULT_CHROME : undefined);
  const browser = await puppeteer.launch({ headless: true, executablePath, args: ['--no-sandbox', '--disable-setuid-sandbox'] });

  const results = [];
  for (const file of pages) {
    results.push(await checkPage(browser, base, file, hubs));
  }
  await browser.close();
  server.close();

  let failed = 0;
  for (const { file, failures, warnings } of results) {
    const status = failures.length === 0 ? 'PASS' : 'FAIL';
    console.log(`[Pages] ${status} ${file}${warnings.length ? ` (${warnings.length} warnings)` : ''}`);
    failures.forEach(line => console.log(`[Pages]   ERROR ${line}`));
    warnings.forEach(line => console.log(`[Pages]   WARN ${line}`));
    failed += failures.length > 0 ? 1 : 0;
  }
  console.log(`[Pages] ${pages.length} pages, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch(err => {
  console.error(`[Pages] ${err.stack}`);
  process.exit(1);
});
