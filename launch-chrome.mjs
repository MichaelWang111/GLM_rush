/**
 * Launch Chrome with remote debugging enabled.
 *
 * Defaults to a dedicated profile at ./.chrome-debug. Log in once in that
 * Chrome window and the session will be reused on later runs.
 *
 * Usage: node launch-chrome.mjs
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const __dirname = dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.CDP_PORT || 9222);
const TARGET_URL = process.env.TARGET_URL || 'https://bigmodel.cn/glm-coding';
const USER_DATA_DIR = resolve(process.env.CHROME_USER_DATA_DIR || join(__dirname, '.chrome-debug'));
const PROFILE_DIRECTORY = process.env.CHROME_PROFILE_DIRECTORY || 'Default';
const DEBUG_URL = `http://127.0.0.1:${PORT}/json/version`;

const CHROME_PATHS = [
  process.env.CHROME_PATH,
  join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

function findChrome() {
  for (const chromePath of CHROME_PATHS) {
    if (existsSync(chromePath)) return chromePath;
  }
  throw new Error('Chrome not found. Set CHROME_PATH to chrome.exe and retry.');
}

async function readCdpInfo() {
  const response = await fetch(DEBUG_URL);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function waitForCdp(timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      return await readCdpInfo();
    } catch {
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  return null;
}

async function main() {
  try {
    const existing = await readCdpInfo();
    console.log(`[OK] Chrome debugging already available: ${DEBUG_URL}`);
    console.log(`     Browser: ${existing.Browser}`);
    console.log('Now run: node index.mjs');
    return;
  } catch {
    // Not running yet.
  }

  const chromePath = findChrome();
  mkdirSync(USER_DATA_DIR, { recursive: true });

  const args = [
    '--remote-debugging-address=127.0.0.1',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${USER_DATA_DIR}`,
    `--profile-directory=${PROFILE_DIRECTORY}`,
    '--no-first-run',
    '--no-default-browser-check',
    TARGET_URL,
  ];

  console.log('[*] Starting Chrome with remote debugging...');
  console.log(`    Chrome:  ${chromePath}`);
  console.log(`    Profile: ${USER_DATA_DIR}`);
  console.log(`    Debug:   ${DEBUG_URL}`);
  console.log(`    URL:     ${TARGET_URL}`);
  console.log('');
  console.log('If this profile is not logged in, log in once in the opened Chrome window.');

  const child = spawn(chromePath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();

  process.stdout.write('[*] Waiting for debug port');
  const info = await waitForCdp();
  if (!info) {
    console.log('');
    throw new Error(
      `Debug port was not reachable after 30s. Check ${DEBUG_URL}, or try CDP_PORT=9223 node launch-chrome.mjs.`,
    );
  }

  console.log('');
  console.log(`[OK] Chrome debugging ready: ${DEBUG_URL}`);
  console.log(`     Browser: ${info.Browser}`);
  console.log('Now run: node index.mjs');
}

main().catch(error => {
  console.error(`[ERROR] ${error.message}`);
  process.exitCode = 1;
});
