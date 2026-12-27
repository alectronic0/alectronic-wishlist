/**
 * CDP helper for the sync scripts.
 *
 * Drives the signed-in automation Chrome (port 9222) through ~/.agent/bin/cdp.
 * Each call opens its own window and closes it afterwards, so the user's tabs are never navigated.
 */

const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const CDP = path.join(os.homedir(), '.agent', 'bin', 'cdp');
const LOAD_WAIT_MS = 8000;

function cdp(...args) {
  return execFileSync(CDP, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
}

// Some URLs are scraped from pages (LEGO order links), so anything that is not a plain https/http
// URL is refused.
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

function evaluate(windowId, expression) {
  let value = JSON.parse(cdp('eval', windowId, expression));
  // cdp prints the evaluated string JSON-encoded, so a JSON payload is encoded twice
  if (typeof value === 'string') {
    value = JSON.parse(value);
  }
  return value;
}

/**
 * Opens `url` in a new tab and hands `work` an `evalHere(expression)` function for that tab, plus
 * `goTo(url)` to move the same tab on; the tab is closed afterwards. The bridge gives up on a single
 * evaluation after about a minute, so long jobs should be split into several short evaluations.
 */
async function withTab(url, work, waitMs = LOAD_WAIT_MS) {
  const windowId = cdp('open', shellSafeUrl(url)).split(/\s+/).pop();
  if (!/^[A-F0-9]+$/i.test(windowId)) {
    throw new Error(`Chrome did not return a window id for ${url}`);
  }
  try {
    await sleep(waitMs);
    const evalHere = async expression => evaluate(windowId, expression);
    const goTo = async (next, wait = waitMs) => {
      await evalHere(`(location.href = ${JSON.stringify(shellSafeUrl(next))}, '""')`);
      await sleep(wait);
    };
    return await work(evalHere, goTo);
  } finally {
    cdp('close', windowId);
  }
}

/**
 * Opens `url` in a new tab, evaluates `expression` there (it must return a JSON string) and closes the tab.
 */
async function evalInNewTab(url, expression, waitMs = LOAD_WAIT_MS) {
  return withTab(url, evalHere => evalHere(expression), waitMs);
}

module.exports = { evalInNewTab, withTab, shellSafeUrl, sleep };
