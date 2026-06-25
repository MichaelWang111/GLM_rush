/**
 * GLM Coding Plan Rush v11.0
 *
 * Flow:
 * 1. Connect Chrome CDP on port 9222.
 * 2. Click the subscription button or process an existing captcha.
 * 3. Capture Tencent captcha image URL from network, with DOM URL fallback.
 * 4. Ask OCR server for coordinates, then run a separate clicker.
 * 5. If captcha says retry, refresh captcha and loop.
 * 6. If payment dialog has no real amount, close it and retry.
 * 7. If real amount appears, stop and wait for any key.
 *
 * Global kill switch: Ctrl+Z anywhere.
 */

import CDP from "chrome-remote-interface";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEBUG_DIR = join(__dirname, "debug");

const CDP_HOST = "127.0.0.1";
const CDP_PORT = 9222;
const TARGET_URL = "https://bigmodel.cn/glm-coding";
const BUTTON_XPATH = "/html/body/div[1]/div[2]/div[1]/div[2]/div[4]/div[2]/div/div[4]/button";
const CAPTCHA_CONFIRM_XPATH = "//*[@id=\"tCaptchaDyMainWrap\"]/div[2]/div[2]/div[1]";
const PAY_DIALOG_CLOSE_XPATH = "//*[@id=\"app\"]/div[2]/div[1]/div[2]/div[1]/div[1]/div/div/div[1]/button";
const CLICK_DELAY = 0;
const PYTHON_EXE = "D:\\Envs\\miniconda3\\envs\\ocr_env_cu129\\python.exe";
const OCR_SERVER = "http://127.0.0.1:9900/ocr";

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function ensureDebugDir() { mkdirSync(DEBUG_DIR, { recursive: true }); }
function log(tag, msg) {
  const ts = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  console.log(`[${ts}] [${tag}] ${msg}`);
}

let captchaUrl = null;

async function evalPage(Runtime, expression) {
  const result = await Runtime.evaluate({ expression, returnByValue: true });
  if (result.exceptionDetails) {
    const message = result.exceptionDetails.exception?.description || result.exceptionDetails.text || "Runtime.evaluate failed";
    throw new Error(message);
  }
  return result.result.value;
}

function startHotkeyKiller() {
  const child = spawn(PYTHON_EXE, ["hotkey_killer.py", String(process.pid)], {
    cwd: __dirname,
    stdio: "ignore",
    detached: true,
    windowsHide: true,
  });
  child.unref();
  log("HOTKEY", "Global Ctrl+Z kill switch enabled");
}

function waitForAnyKey() {
  return new Promise(resolve => {
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.once("data", () => {
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
      process.stdin.pause();
      resolve();
    });
  });
}

function runClicker(positions) {
  const positionsPath = join(DEBUG_DIR, "click_positions.json");
  writeFileSync(positionsPath, JSON.stringify({ positions }, null, 2));
  return new Promise((resolve, reject) => {
    const child = spawn(PYTHON_EXE, ["captcha_clicker.py", positionsPath, String(CLICK_DELAY)], {
      cwd: __dirname,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30000,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", data => { out += data.toString(); });
    child.stderr.on("data", data => { err += data.toString(); });
    child.on("close", code => {
      if (code !== 0) {
        reject(new Error(err.slice(0, 500) || "captcha_clicker exited " + code));
        return;
      }
      try { resolve(JSON.parse(out)); }
      catch { reject(new Error("clicker output parse failed: " + out.slice(0, 300))); }
    });
    child.on("error", reject);
  });
}

async function captchaVisible(Runtime) {
  return evalPage(Runtime, `(() => {
    const sels = ['iframe[src*="captcha"]', 'iframe[src*="turing"]', 'iframe[id*="tcaptcha"]', '[class*="tcaptcha"]', '[class*="tencent-captcha"]', '#tCaptchaDyMainWrap'];
    return sels.some(s => Array.from(document.querySelectorAll(s)).some(el => {
      const r = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      const onscreen = r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      return onscreen && r.width > 1 && r.height > 1 && style.display !== 'none' && style.visibility !== 'hidden';
    }));
  })()`);
}

async function getCaptchaInfo(Runtime) {
  return evalPage(Runtime, `(() => {
    function onscreen(el) {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight && r.width > 1 && r.height > 1 && style.display !== 'none' && style.visibility !== 'hidden';
    }
    const wrap = Array.from(document.querySelectorAll('#tCaptchaDyMainWrap,.tencent-captcha-dy__content,[class*="tencent-captcha"]')).find(onscreen) || document;
    const header = wrap.querySelector ? wrap.querySelector('.tencent-captcha-dy__header-text') : document.querySelector('.tencent-captcha-dy__header-text');
    const inst = (header ? (header.innerText || header.textContent || '') : '').replace(/\s+/g, ' ').trim();

    const bgEl = wrap.querySelector ? wrap.querySelector('.tencent-captcha-dy__verify-bg-img') : document.querySelector('.tencent-captcha-dy__verify-bg-img');
    let bgUrl = '';
    if (bgEl) {
      const bg = window.getComputedStyle(bgEl).backgroundImage || '';
      const m = bg.match(/url\(["']?([^"')]+)["']?\)/);
      if (m) bgUrl = m[1];
    }

    const area = Array.from(document.querySelectorAll('.tencent-captcha-dy__image-area')).find(onscreen);
    if (!area) return { inst, bgUrl, bbox: null };
    const r = area.getBoundingClientRect();
    return {
      inst,
      bgUrl,
      bbox: { x: r.x, y: r.y, w: r.width, h: r.height },
      win: {
        dpr: window.devicePixelRatio || 1,
        screenX: window.screenX || 0,
        screenY: window.screenY || 0,
        chromeTop: Math.max(0, window.outerHeight - window.innerHeight),
      },
    };
  })()`);
}

async function refreshCaptcha(Runtime, requireRetryError = false) {
  const requireError = requireRetryError ? "true" : "false";
  return evalPage(Runtime, `(() => {
    const root = document.querySelector('#tCaptchaDyMainWrap') || document;
    const text = ((root.innerText || '') + ' ' + (document.body ? document.body.innerText || '' : '')).replace(/\s+/g, ' ').trim();
    const hasRetryError = text.includes('\u9a8c\u8bc1\u9519\u8bef') || text.includes('\u8bf7\u91cd\u8bd5') || text.includes('\u9a8c\u8bc1\u5931\u8d25') || text.includes('\u9519\u8bef');
    if (${requireError} && !hasRetryError) return { matched: false, clicked: false, text };

    const directSelectors = [
      '.tencent-captcha-dy__refresh',
      '.tcaptcha-refresh',
      '[class*="refresh"]',
      '[class*="reload"]',
      '[class*="reset"]',
      '[aria-label*="\u5237\u65b0"]',
      '[title*="\u5237\u65b0"]',
    ];
    let el = null;
    for (const selector of directSelectors) {
      el = root.querySelector(selector) || document.querySelector(selector);
      if (el) break;
    }
    if (!el) {
      const candidates = Array.from(root.querySelectorAll('button,i,svg,span,div'));
      el = candidates.find(node => {
        const raw = [node.innerText, node.getAttribute('aria-label'), node.getAttribute('title'), node.className].filter(Boolean).join(' ');
        return raw.includes('\u5237\u65b0') || /refresh|reload|reset|tcaptcha.*refresh|captcha.*refresh/i.test(raw);
      });
    }
    if (!el) return { matched: hasRetryError || !${requireError}, clicked: false, text };
    el.click();
    return { matched: hasRetryError || !${requireError}, clicked: true, text };
  })()`);
}

async function inspectPayDialog(Runtime) {
  return evalPage(Runtime, `(() => {
    const dialog = document.querySelector('.el-dialog.pay-dialog');
    if (!dialog) return { visible: false, hasAmount: false, text: '', priceText: '' };
    const style = window.getComputedStyle(dialog);
    const rect = dialog.getBoundingClientRect();
    const visible = rect.width > 1 && rect.height > 1 && style.display !== 'none' && style.visibility !== 'hidden';
    const text = (dialog.innerText || '').replace(/\s+/g, ' ').trim();
    const priceText = Array.from(dialog.querySelectorAll('.price-item,.info-price,.code-info-box-title-content,.calculate-content-item'))
      .map(el => (el.innerText || el.textContent || '').replace(/\s+/g, '').trim())
      .join(' ');
    const hasAmount = /[\u00a5\uffe5]\s*\d+(?:\.\d+)?/.test(priceText) || /\d+(?:\.\d+)?\s*[\u00a5\uffe5]/.test(priceText);
    return { visible, hasAmount, text, priceText };
  })()`);
}

async function closePayDialog(Runtime) {
  return evalPage(Runtime, `(() => {
    let el = document.evaluate(${JSON.stringify(PAY_DIALOG_CLOSE_XPATH)}, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    if (!el) el = document.querySelector('.el-dialog.pay-dialog .el-dialog__headerbtn');
    if (!el) return false;
    el.click();
    return true;
  })()`);
}

async function clickCaptchaConfirm(Runtime) {
  return evalPage(Runtime, `(() => {
    let el = document.evaluate(${JSON.stringify(CAPTCHA_CONFIRM_XPATH)}, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    if (!el) el = document.querySelector('.tencent-captcha-dy__verify-confirm-btn');
    if (!el) return false;
    const cls = String(el.className || '');
    if (cls.includes('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
    el.click();
    return true;
  })()`);
}

async function captchaConfirmEnabled(Runtime) {
  return evalPage(Runtime, `(() => {
    let el = document.evaluate(${JSON.stringify(CAPTCHA_CONFIRM_XPATH)}, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    if (!el) el = document.querySelector('.tencent-captcha-dy__verify-confirm-btn');
    if (!el) return false;
    const cls = String(el.className || '');
    return !cls.includes('disabled') && el.getAttribute('aria-disabled') !== 'true';
  })()`);
}

async function waitForPayDialogOrRetry(Runtime) {
  await sleep(500);
  const start = Date.now();
  while (Date.now() - start < 45000) {
    const pay = await inspectPayDialog(Runtime);
    if (pay.visible) {
      log("PAY", "Dialog visible, waiting 0.5s before amount check...");
      await sleep(500);
      const stablePay = await inspectPayDialog(Runtime);
      log("PAY", "Dialog stable | hasAmount=" + stablePay.hasAmount + " | priceText=" + stablePay.priceText);
      if (stablePay.hasAmount) {
        log("DONE", "Real payment amount detected. Press any key to exit, or Ctrl+Z to force kill.");
        await waitForAnyKey();
        return "done";
      }

      log("PAY", "Empty payment amount, closing dialog and retrying...");
      const closed = await closePayDialog(Runtime);
      log(closed ? "CLICK" : "WARN", closed ? "Empty pay dialog closed" : "Pay dialog close button not found");
      await sleep(800);
      return "retry";
    }

    if (await captchaVisible(Runtime)) {
      const refreshed = await refreshCaptcha(Runtime, true);
      if (refreshed.matched) {
        captchaUrl = null;
        log(refreshed.clicked ? "CLICK" : "WARN", refreshed.clicked ? "Captcha retry error refreshed" : "Retry error detected but refresh button not found");
        await sleep(500);
        return "retry";
      }
      await sleep(200);
      continue;
    }

    await sleep(300);
  }
  log("WARN", "No payment dialog after captcha, retrying...");
  return "retry";
}

async function connectClient() {
  const targets = await CDP.List({ host: CDP_HOST, port: CDP_PORT });
  const target = targets.find(item => item.url.includes("bigmodel.cn") && item.type === "page");
  if (!target) throw new Error("bigmodel.cn page not found. Open it first.");

  const client = await CDP({ host: CDP_HOST, port: CDP_PORT, target: target.id });
  const { Runtime, Network } = client;
  await Runtime.enable();
  await Network.enable();
  log("OK", "Connected: " + target.title);

  client.on("Network.responseReceived", params => {
    const url = params.response.url;
    if (url.includes("cap_union_new_getcapbysig")) {
      captchaUrl = url;
      log("NET", "Captcha image URL captured");
    }
  });

  return { client, Runtime, Network };
}

async function clickSubscribeButton(Runtime, buttonExpr) {
  const button = await evalPage(Runtime, buttonExpr);
  if (!button || !button.clickable) return { clicked: false, button };
  log("CLICK", button.text);
  await Runtime.evaluate({
    expression: `(() => {
      const el = document.evaluate(${JSON.stringify(BUTTON_XPATH)}, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      if (el) {
        el.scrollIntoView({ block: 'center', inline: 'center' });
        el.click();
      }
    })()`,
  });
  return { clicked: true, button };
}

async function waitForCaptchaUrl(timeoutMs) {
  let waited = 0;
  while (!captchaUrl && waited < timeoutMs) {
    await sleep(500);
    waited += 500;
  }
  return waited;
}

async function downloadCaptchaImage(Network, imageUrl) {
  const cookies = await Network.getCookies({ urls: [imageUrl, TARGET_URL] });
  const cookieStr = cookies.cookies.map(cookie => cookie.name + "=" + cookie.value).join("; ");
  const response = await fetch(imageUrl, { headers: { Cookie: cookieStr, Referer: TARGET_URL } });
  const imageBuf = Buffer.from(await response.arrayBuffer());
  log("OK", "Image downloaded: " + imageBuf.length + " bytes");
  ensureDebugDir();
  const imagePath = join(DEBUG_DIR, "captcha_bg.png");
  writeFileSync(imagePath, imageBuf);
  log("OK", "Saved: " + imagePath);
  return imagePath;
}

function parseCaptchaChars(instruction) {
  const match = instruction.match(/\u8bf7\u4f9d\u6b21\u70b9\u51fb[\uff1a:]\s*(.+)/);
  return match ? match[1].trim().split(/\s+/) : null;
}

function screenBboxFromCaptchaInfo(captchaInfo) {
  const win = captchaInfo.win || { dpr: 1, screenX: 0, screenY: 0, chromeTop: 0 };
  const dpr = win.dpr || 1;
  const cssX1 = win.screenX + captchaInfo.bbox.x;
  const cssY1 = win.screenY + win.chromeTop + captchaInfo.bbox.y;
  const cssX2 = cssX1 + captchaInfo.bbox.w;
  const cssY2 = cssY1 + captchaInfo.bbox.h;
  return {
    x1: Math.round(cssX1 * dpr),
    y1: Math.round(cssY1 * dpr),
    x2: Math.round(cssX2 * dpr),
    y2: Math.round(cssY2 * dpr),
    dpr,
    chromeTop: win.chromeTop,
  };
}

async function main() {
  startHotkeyKiller();
  const { client, Runtime, Network } = await connectClient();
  const buttonExpr = `(() => {
    const el = document.evaluate(${JSON.stringify(BUTTON_XPATH)}, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
    const cls = String(el.className || '');
    const style = window.getComputedStyle(el);
    const visible = r.width > 1 && r.height > 1 && style.display !== 'none' && style.visibility !== 'hidden';
    const busy = text.includes('\u8ba2\u9605\u4e2d') || text.includes('\u52a0\u8f7d') || cls.includes('loading') || el.getAttribute('aria-busy') === 'true';
    const disabled = !!el.disabled || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true' || cls.includes('disabled') || cls.includes('is-disabled');
    return { text, clickable: visible && !disabled && !busy, busy, disabled, visible, x: r.x, y: r.y, w: r.width, h: r.height };
  })()`;

  try {
    for (let attempt = 1; attempt <= 300; attempt++) {
      let existingCaptcha = await captchaVisible(Runtime);
      if (!existingCaptcha) {
        captchaUrl = null;
        const clicked = await clickSubscribeButton(Runtime, buttonExpr);
        if (!clicked.clicked) {
          if (attempt % 20 === 1) log("WAIT", "Button not ready: " + (clicked.button ? JSON.stringify({ text: clicked.button.text, busy: clicked.button.busy, disabled: clicked.button.disabled, visible: clicked.button.visible }) : "not found") + ", attempt " + attempt);
          await sleep(1000);
          continue;
        }
        const waited = await waitForCaptchaUrl(15000);
        if (!captchaUrl) {
          log("WARN", "No captcha URL captured after click, retrying...");
          await sleep(2000);
          continue;
        }
        log("OK", "Captcha URL captured after " + waited + "ms");
      } else if (existingCaptcha && !captchaUrl) {
        const confirmEnabled = await captchaConfirmEnabled(Runtime);
        if (!confirmEnabled) {
          captchaUrl = null;
          const refreshedDisabled = await refreshCaptcha(Runtime, false);
          log(refreshedDisabled.clicked ? "CLICK" : "CAPTCHA", refreshedDisabled.clicked ? "Disabled captcha refreshed" : "Captcha confirm disabled; waiting for image URL");
          const waitedDisabled = await waitForCaptchaUrl(3000);
          if (!captchaUrl) {
            log("CAPTCHA", "No captcha URL after disabled-refresh wait, retrying loop...");
            await sleep(500);
            continue;
          }
          log("OK", "Captcha URL captured after disabled-refresh " + waitedDisabled + "ms");
        } else {
        captchaUrl = null;
        const refreshed = await refreshCaptcha(Runtime, false);
        log(refreshed.clicked ? "CLICK" : "CAPTCHA", refreshed.clicked ? "Existing captcha refreshed" : "Existing captcha visible; waiting for image URL");
        const waited = await waitForCaptchaUrl(3000);
        if (!captchaUrl) {
          log("CAPTCHA", "No captcha URL after refresh wait, retrying loop...");
          await sleep(500);
          continue;
        }
        log("OK", "Captcha URL captured after refresh " + waited + "ms");
        }
      } else {
        log("CAPTCHA", "Existing captcha detected; processing latest captured image");
      }

      const captchaInfo = await getCaptchaInfo(Runtime);
      log("CAPTCHA", "Instruction: " + (captchaInfo.inst || "(none)") + " | BBox: " + JSON.stringify(captchaInfo.bbox) + " | Win: " + JSON.stringify(captchaInfo.win));
      if (!captchaInfo.bbox) {
        log("WARN", "No image area bbox, retrying...");
        await sleep(1000);
        continue;
      }

      const chars = parseCaptchaChars(captchaInfo.inst || "");
      if (!chars) {
        log("WARN", "Cannot parse chars from: " + captchaInfo.inst);
        await sleep(1000);
        continue;
      }
      log("CAPTCHA", "Target chars: " + chars.join(" "));

      const imageUrl = captchaUrl || captchaInfo.bgUrl;
      if (!imageUrl) {
        log("WARN", "No captcha image URL available, refreshing...");
        captchaUrl = null;
        await refreshCaptcha(Runtime, false);
        await sleep(500);
        continue;
      }

      const imagePath = await downloadCaptchaImage(Network, imageUrl);
      const bbox = screenBboxFromCaptchaInfo(captchaInfo);
      log("DPR", "ratio=" + bbox.dpr + " chromeTop=" + bbox.chromeTop + " screen_bbox=(" + bbox.x1 + "," + bbox.y1 + ")-(" + bbox.x2 + "," + bbox.y2 + ")");

      let solverResult;
      try {
        const ocrResp = await fetch(OCR_SERVER, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image_path: imagePath, chars, x1: bbox.x1, y1: bbox.y1, x2: bbox.x2, y2: bbox.y2 }),
        });
        solverResult = await ocrResp.json();
        if (!ocrResp.ok || solverResult.error) {
          throw new Error(solverResult.error || "OCR server HTTP " + ocrResp.status);
        }
      } catch (error) {
        log("ERROR", "OCR server call failed: " + error.message);
        await sleep(1000);
        continue;
      }

      log("RESULT", JSON.stringify(solverResult));
      const positions = solverResult.valid_positions || solverResult.positions || [];
      if (positions.length < chars.length) {
        captchaUrl = null;
        log("WARN", "OCR returned " + positions.length + "/" + chars.length + " clickable positions; refreshing captcha...");
        const refreshed = await refreshCaptcha(Runtime, false);
        log(refreshed.clicked ? "CLICK" : "WARN", refreshed.clicked ? "Captcha refreshed after weak OCR" : "Refresh button not found after weak OCR");
        await sleep(500);
        continue;
      }

      try {
        const clickResult = await runClicker(positions);
        log("CLICK", JSON.stringify(clickResult));
      } catch (error) {
        log("ERROR", "Clicker failed: " + error.message);
        await sleep(1000);
        continue;
      }

      const confirmClicked = await clickCaptchaConfirm(Runtime);
      log(confirmClicked ? "CLICK" : "WARN", confirmClicked ? "Captcha confirm clicked" : "Captcha confirm XPath not found");

      const result = await waitForPayDialogOrRetry(Runtime);
      if (result === "done") break;
    }
  } finally {
    await client.close();
  }
}

main().catch(error => {
  log("ERROR", error.stack || error.message);
  process.exitCode = 1;
});
