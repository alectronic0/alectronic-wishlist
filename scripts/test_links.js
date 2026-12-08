#!/usr/bin/env node

/**
 * Link test
 *
 * Requests every URL in js/content.js. 404 and 410 fail the run (exit 1). Bot walls
 * (401/403/429/503) and network errors are "unverified": reported, never failing.
 *
 * Usage:
 *   node scripts/test_links.js
 */

const { collectUrls, checkHost, CONTENT_FILE } = require('./check_links');

const DEAD_STATUSES = [404, 410];

function sectionOf(trail) {
  return trail.split('/')[1] || '(root)';
}

function groupByHost(found) {
  const byHost = new Map();
  for (const url of found.keys()) {
    const host = new URL(url).host;
    byHost.set(host, [...(byHost.get(host) || []), url]);
  }
  return [...byHost.values()];
}

function printTable(rows) {
  const header = ['Section', 'Checked', 'OK', 'Dead', 'Unverified'];
  const table = [header, ...rows];
  const widths = header.map((_, col) => Math.max(...table.map(row => String(row[col]).length)));
  for (const row of table) {
    console.log(row.map((cell, col) => String(cell).padEnd(widths[col])).join('  '));
  }
}

async function main() {
  global.window = {};
  require(CONTENT_FILE);
  const found = new Map();
  collectUrls(global.window.SITE_CONTENT, '', found);

  const results = new Map();
  await Promise.all(groupByHost(found).map(urls => checkHost(urls, results)));

  const sections = new Map();
  const dead = [];
  const unverified = [];
  for (const [url, status] of results) {
    const trail = found.get(url);
    const section = sectionOf(trail);
    const stats = sections.get(section) || { checked: 0, ok: 0, dead: 0, unverified: 0 };
    stats.checked++;
    sections.set(section, stats);
    if (status === 200) {
      stats.ok++;
      continue;
    }
    const line = `${status}  ${url}  (${trail})`;
    if (DEAD_STATUSES.includes(status)) {
      stats.dead++;
      dead.push(line);
      continue;
    }
    stats.unverified++;
    unverified.push(line);
  }

  unverified.forEach(line => console.log(`[Links] UNVERIFIED ${line}`));
  dead.forEach(line => console.log(`[Links] DEAD ${line}`));
  printTable([...sections].map(([name, s]) => [name, s.checked, s.ok, s.dead, s.unverified]));
  console.log(`[Links] ${results.size} checked, ${dead.length} dead, ${unverified.length} unverified`);
  if (dead.length > 0) {
    process.exit(1);
  }
}

main();
