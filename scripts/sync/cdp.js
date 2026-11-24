/**
 * CDP helper for the sync scripts.
 *
 * Drives the signed-in automation Chrome (port 9222) through ~/.agent/scripts/cdp_bridge.py.
 * Each call opens its own tab and closes it afterwards, so the user's tabs are never navigated.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const CDP_BRIDGE = path.join(os.homedir(), '.agent', 'scripts', 'cdp_bridge.py');
const POWERSHELL = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const DEVTOOLS = 'http://localhost:9222';
const LOAD_WAIT_MS = 8000;

// WSL reaches Windows Chrome through PowerShell; native Linux talks to the DevTools port directly
const USE_POWERSHELL = fs.existsSync(POWERSHELL);

function powershell(command) {
  // cwd must be a Windows path or PowerShell prints a UNC warning into stdout
  return execFileSync(POWERSHELL, ['-NoProfile', '-Command', command], { encoding: 'utf8', cwd: '/mnt/c' }).trim();
}

// URLs reach PowerShell inside a single-quoted string, and some are scraped from pages (LEGO order
// links), so anything that is not a plain https/http URL is refused and quotes are escaped.
function shellSafeUrl(url) {
  const parsed = new URL(url);
  if (!['https:', 'http:'].includes(parsed.protocol)) {
    throw new Error(`Refusing to open non-web URL: ${url}`);
  }
  return parsed.href.replace(/'/g, '%27');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function evaluate(urlFilter, expression) {
  const stdout = execFileSync('python3', [CDP_BRIDGE, 'eval', urlFilter, expression], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  let value = JSON.parse(stdout);
  // The bridge prints the evaluated string JSON-encoded, so a JSON payload is encoded twice
  if (typeof value === 'string') {
    value = JSON.parse(value);
  }
  return value;
}

async function devtools(route, method = 'GET') {
  const response = await fetch(`${DEVTOOLS}${route}`, { method });
  if (!response.ok) {
    throw new Error(`DevTools ${route} answered ${response.status}`);
  }
  return response.json();
}

async function openTab(url) {
  if (USE_POWERSHELL) {
    return powershell(`(Invoke-RestMethod -Method Put -Uri '${DEVTOOLS}/json/new?${shellSafeUrl(url)}').id`);
  }
  return (await devtools(`/json/new?${encodeURIComponent(shellSafeUrl(url))}`, 'PUT')).id;
}

async function tabUrl(tabId) {
  if (USE_POWERSHELL) {
    return powershell(`((Invoke-RestMethod -Uri '${DEVTOOLS}/json/list') | Where-Object { $_.id -eq '${tabId}' }).url`);
  }
  const tab = (await devtools('/json/list')).find(entry => entry.id === tabId);
  return tab ? tab.url : '';
}

async function closeTab(tabId) {
  if (USE_POWERSHELL) {
    powershell(`Invoke-RestMethod -Uri '${DEVTOOLS}/json/close/${tabId}' | Out-Null`);
    return;
  }
  await fetch(`${DEVTOOLS}/json/close/${tabId}`);
}

/**
 * Opens `url` in a new tab and hands `work` an `evalHere(expression)` function for that tab, plus
 * `goTo(url)` to move the same tab on; the tab is closed afterwards. The bridge gives up on a single
 * evaluation after about a minute, so long jobs should be split into several short evaluations.
 */
async function withTab(url, work, waitMs = LOAD_WAIT_MS) {
  const tabId = await openTab(url);
  if (!/^[A-F0-9]+$/i.test(tabId)) {
    throw new Error(`Chrome did not return a tab id for ${url}`);
  }
  try {
    await sleep(waitMs);
    // The bridge finds tabs by URL, and sites redirect or rewrite it, so ask Chrome where the tab ended up.
    // Another tab on the same URL shares the signed-in session, so it serves equally well.
    const evalHere = async expression => evaluate((await tabUrl(tabId)).replace(/[\[\]]/g, '?'), expression);
    const goTo = async (next, wait = waitMs) => {
      await evalHere(`(location.href = ${JSON.stringify(shellSafeUrl(next))}, '""')`);
      await sleep(wait);
    };
    return await work(evalHere, goTo);
  } finally {
    await closeTab(tabId);
  }
}

/**
 * Opens `url` in a new tab, evaluates `expression` there (it must return a JSON string) and closes the tab.
 */
async function evalInNewTab(url, expression, waitMs = LOAD_WAIT_MS) {
  return withTab(url, evalHere => evalHere(expression), waitMs);
}

module.exports = { evalInNewTab, withTab, shellSafeUrl, sleep };
