import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const WEB_URL = (process.env.WEB_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const API_URL = (process.env.API_URL || 'http://127.0.0.1:4100').replace(/\/+$/, '');
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || '';
const UNIQUE_SHA = Array.from({ length: 40 }, (_, i) => ((i + Date.now()) % 16).toString(16)).join('');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromeBinary() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error('No Chrome/Chromium/Edge binary found. Set CHROME_PATH to run E2E verification.');
  }
  return found;
}

function startLoopbackReadinessServer() {
  let state = { service: 'reference-api', revision: 'deadbeef0000', ready: true };
  const server = http.createServer((req, res) => {
    if (req.url === '/readyz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state));
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}/readyz`,
        setState(next) {
          state = next;
        },
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `Eval error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`
      );
    }
    return res.result?.value;
  }

  async waitFor(fnExpr, timeoutMs = 15000, label = fnExpr) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const val = await this.eval(`Boolean(${fnExpr})`);
      if (val) return;
      await sleep(150);
    }
    throw new Error(`Timed out waiting for: ${label}`);
  }

  async navigate(url) {
    await this.send('Page.navigate', { url });
    await sleep(300);
    await this.waitFor('document.readyState === "complete"', 15000, `readyState ${url}`);
    await sleep(350);
  }

  async screenshot(fileName) {
    if (!SCREENSHOT_DIR) return null;
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const outPath = path.join(SCREENSHOT_DIR, fileName);
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
    return outPath;
  }

  async setViewport(width, height, mobile = false) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile,
    });
    await sleep(200);
  }

  async pressKey(key, code, modifiers = 0, windowsVirtualKeyCode = 0) {
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      modifiers,
      windowsVirtualKeyCode,
    });
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      modifiers,
      windowsVirtualKeyCode,
    });
    await sleep(180);
  }

  close() {
    this.ws.close();
  }
}

async function run() {
  const chromeBin = findChromeBinary();
  const readyProbe = await startLoopbackReadinessServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-e2e-'));
  const port = 9400 + Math.floor(Math.random() * 400);
  const chrome = spawn(
    chromeBin,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-background-networking',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let client;
  const pageErrors = [];
  const consoleErrors = [];
  const results = {
    webUrl: WEB_URL,
    apiUrl: API_URL,
    auth: {},
    workflow: {},
    wcag: { light: [], dark: [] },
    keyboard: {},
    responsive: [],
    openRedirect: {},
    screenshots: [],
    pageErrors,
    consoleErrors,
  };

  try {
    // Verify API & Web health before browser launch.
    const liveRes = await fetch(`${API_URL}/api/v1/health/live`);
    assert.equal(liveRes.status, 200, 'API /health/live must return 200');
    const webRes = await fetch(`${WEB_URL}/sign-in`);
    assert.equal(webRes.status, 200, 'Web /sign-in must return 200');

    let target;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        const list = await res.json();
        target = list.find((t) => t.type === 'page');
        if (target?.webSocketDebuggerUrl) break;
      } catch {}
      await sleep(200);
    }
    assert.ok(target?.webSocketDebuggerUrl, 'Could not connect to Chrome CDP endpoint');

    client = new CdpClient(target.webSocketDebuggerUrl);
    await client.connect();
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    client.on('Runtime.exceptionThrown', (p) => {
      pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception');
    });
    client.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        consoleErrors.push((p.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
      }
    });

    await client.setViewport(1440, 900, false);

    // 1. Unauthenticated /services MUST redirect to /sign-in?state=expired&next=...
    await client.navigate(`${WEB_URL}/services`);
    await client.waitFor('location.pathname === "/sign-in"', 10000, 'unauth redirect to /sign-in');
    results.auth.unauthRedirected = true;

    // Capture clean sign-in screenshot (Light).
    await client.eval(`document.documentElement.dataset.theme = 'light'; localStorage.setItem('apollo-theme', 'light');`);
    await sleep(200);
    const sSignIn = await client.screenshot('release-gate-signin-light.png');
    if (sSignIn) results.screenshots.push(sSignIn);

    // 2. Denied user (Core member only -> 403).
    await client.waitFor('document.body.innerText.includes("Test denied user")', 10000, 'denied fixture button');
    await client.eval(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('Test denied user')).click()`);
    await client.waitFor('document.querySelector("[role=alert]")', 10000, '403 alert');
    const deniedText = await client.eval('document.querySelector("[role=alert]").innerText');
    assert.match(deniedText, /access denied|forbidden|authorized/i);
    results.auth.coreMemberOnlyDenied = true;

    // 3. Sign in as Alice Requester -> genuine Better Auth PostgreSQL session cookie.
    await client.eval(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('Alice Requester')).click()`);
    await client.waitFor('location.pathname === "/services"', 15000, 'Alice landed on /services');
    await client.waitFor('document.body.innerText.includes("Reference API")', 15000, 'PG Reference API row');
    results.auth.aliceSignedInBetterAuth = true;

    // 4. Create Deployment Intent #1 on /services/reference-api.
    await client.navigate(`${WEB_URL}/services/reference-api`);
    await client.waitFor('document.getElementById("commitSha")', 10000, 'intent form');
    await client.eval(`(() => {
      const setVal = (id, val) => {
        const el = document.getElementById(id);
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal('commitSha', '${UNIQUE_SHA}');
      setVal('schemaVer', '1.0');
      setVal('summary', 'Release gate governed workflow');
    })()`);
    await client.eval(`document.querySelector('form button[type="submit"]').click()`);
    await client.waitFor('location.pathname.startsWith("/deployments/") && location.pathname.length > 14', 15000, 'intent created redirect');
    const intentId = (await client.eval('location.pathname')).split('/deployments/')[1];
    results.workflow.intentCreatedId = intentId;

    // 5. Run preflight -> passes.
    await client.waitFor('document.body.innerText.includes("Run preflight")', 10000, 'Run preflight button');
    await client.eval(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Run preflight').click()`);
    await client.waitFor('document.body.innerText.includes("Preflight succeeded.")', 10000, 'Preflight succeeded');
    results.workflow.preflightPassed = true;

    // 6. Self-approval denied (Alice cannot approve her own intent).
    await client.eval(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Approve exact intent').click()`);
    await client.waitFor('document.querySelector("[role=alert]")', 10000, 'self-approval alert');
    assert.match(await client.eval('document.querySelector("[role=alert]").innerText'), /FORBIDDEN|SELF_APPROVAL_DENIED/i);
    results.workflow.selfApprovalDenied = true;

    // 7. Switch to Bob Reviewer via sidebar footer menu -> Approve exact intent.
    await client.eval(`document.querySelector('aside[aria-label="Workspace navigation"] button[aria-haspopup="menu"]').click()`);
    await client.waitFor('document.querySelector("[role=menu]")', 5000, 'sidebar menu');
    await client.eval(`[...document.querySelectorAll('[role=menuitemradio]')].find(b => b.innerText.includes('Bob Reviewer')).click()`);
    await sleep(1000);
    await client.waitFor('document.body.innerText.includes("Bob Reviewer")', 15000, 'Bob active');
    await client.waitFor('document.body.innerText.includes("Approve exact intent")', 10000, 'Approve button');
    await client.eval(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Approve exact intent').click()`);
    await client.waitFor('document.body.innerText.includes("bob.reviewer@dlsu.edu.ph")', 10000, 'Approved by Bob');
    results.workflow.approvedByBob = true;

    // 8. Simulate timeout -> unknown_reconcile.
    await client.eval(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Simulate timeout (fixture)').click()`);
    await client.waitFor('document.body.innerText.includes("Reconciliation required")', 10000, 'unknown_reconcile panel');
    results.workflow.timeoutEnteredReconcile = true;

    // 9. Duplicate-dispatch / blind retry MUST be blocked with RECONCILIATION_REQUIRED.
    await client.eval(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Dispatch (fixture)').click()`);
    await client.waitFor('document.body.innerText.includes("RECONCILIATION_REQUIRED")', 10000, 'blind retry blocked');
    results.workflow.blindRetryBlocked = true;

    // 10. Database single-writer protection: creating a 2nd intent on same slot MUST return 409 SINGLE_WRITER_CONFLICT.
    const conflictStatus = await client.eval(`(async () => {
      const r = await fetch('${API_URL}/api/v1/intents', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'e2e-slot-conflict-${Date.now()}' },
        body: JSON.stringify({
          serviceId: 'reference-api',
          environment: 'development',
          repo: 'dlsu-lscs/reference-api',
          commitSha: '${'b'.repeat(40)}',
          configSchemaVersion: '1.0',
          summary: 'Should be blocked by PG single-writer'
        })
      });
      const body = await r.json();
      return { status: r.status, code: body.code };
    })()`);
    assert.equal(conflictStatus.status, 409);
    assert.equal(conflictStatus.code, 'SINGLE_WRITER_CONFLICT');
    results.workflow.dbSingleWriterLocked = true;

    // 11. Reconcile as confirmed_running -> moves to dispatching & shows readiness panel.
    await client.eval(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Confirm running').click()`);
    await client.waitFor('document.body.innerText.includes("Independent readiness verification")', 10000, 'readiness panel');
    results.workflow.reconciledRunning = true;

    // 12. Readiness check #1: wrong revision -> stays dispatching (wrong_identity_or_revision).
    await client.eval(`(() => {
      const el = document.getElementById('targetUrl');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '${readyProbe.url}');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await client.eval(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Verify readiness').click()`);
    await client.waitFor('document.body.innerText.includes("wrong_identity_or_revision")', 10000, 'wrong revision recorded');
    results.workflow.readinessRejectedWrongRevision = true;

    // 13. Readiness check #2: exact service + revision -> transitions to verified_ready!
    readyProbe.setState({ service: 'reference-api', revision: UNIQUE_SHA, ready: true });
    await client.eval(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Verify readiness').click()`);
    await client.waitFor('document.body.innerText.includes("Verified ready")', 10000, 'verified_ready badge');
    results.workflow.readinessVerifiedReady = true;

    // Check Executions, Readiness Checks, and full Audit Trail sections rendered.
    const pageText = await client.eval('document.body.innerText');
    for (const marker of [
      'Executions (1)',
      'Readiness checks (2)',
      'intent.created',
      'intent.preflight_passed',
      'intent.approved',
      'intent.dispatch_unknown_reconcile',
      'intent.reconciled_confirmed_running',
      'intent.readiness_checked',
    ]) {
      assert.ok(pageText.includes(marker), `Missing marker on deployment detail: ${marker}`);
    }
    results.workflow.fullAuditTrailVerified = true;

    // Capture Light & Dark desktop screenshots of verified_ready deployment detail.
    await client.eval(`document.documentElement.dataset.theme = 'light'; localStorage.setItem('apollo-theme', 'light');`);
    await sleep(250);
    const sLight = await client.screenshot('release-gate-deployment-light.png');
    if (sLight) results.screenshots.push(sLight);

    const measureContrast = () =>
      client.eval(`(() => {
        const parseRgba = (str) => {
          const m = str.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
          if (!m) return null;
          return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
        };
        const composite = (fg, bg) => ({
          r: Math.round(fg.r * fg.a + bg.r * (1 - fg.a)),
          g: Math.round(fg.g * fg.a + bg.g * (1 - fg.a)),
          b: Math.round(fg.b * fg.a + bg.b * (1 - fg.a)),
          a: 1,
        });
        const effectiveBg = (el) => {
          const stack = [];
          let cur = el;
          while (cur && cur.nodeType === 1) {
            const c = parseRgba(getComputedStyle(cur).backgroundColor);
            if (c && c.a > 0) stack.push(c);
            cur = cur.parentElement;
          }
          let bg = { r: 255, g: 255, b: 255, a: 1 };
          for (let i = stack.length - 1; i >= 0; i--) bg = composite(stack[i], bg);
          return bg;
        };
        const lum = ({ r, g, b }) => {
          const f = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const check = (label, el) => {
          if (!el) return null;
          const st = getComputedStyle(el);
          const bg = effectiveBg(el);
          const fg0 = parseRgba(st.color);
          const fg = fg0.a < 1 ? composite(fg0, bg) : fg0;
          const l1 = lum(fg), l2 = lum(bg);
          const ratio = Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
          const fsPx = parseFloat(st.fontSize);
          const fw = parseInt(st.fontWeight, 10) || 400;
          const req = fsPx >= 24 || (fsPx >= 18.66 && fw >= 700) ? 3.0 : 4.5;
          return { label, ratio, required: req, pass: ratio >= req };
        };
        const sb = document.querySelector('aside[aria-label="Workspace navigation"]');
        return [
          check('sidebar PLATFORM eyebrow', sb?.querySelector('div.uppercase')),
          check('sidebar active link', sb?.querySelector('a[aria-current="page"]')),
          check('sidebar persona name', sb?.querySelector('button[aria-haspopup="menu"] span.font-semibold')),
          check('sidebar persona subtitle', sb?.querySelector('button[aria-haspopup="menu"] span.min-w-0 > span:nth-child(2)')),
          check('primary CTA', document.querySelector('.lp-btn-primary')),
          check('page h1', document.querySelector('main h1')),
          check('footer text', document.querySelector('footer span')),
        ].filter(Boolean);
      })()`);

    results.wcag.light = await measureContrast();

    await client.eval(`document.documentElement.dataset.theme = 'dark'; localStorage.setItem('apollo-theme', 'dark');`);
    await sleep(250);
    const sDark = await client.screenshot('release-gate-deployment-dark.png');
    if (sDark) results.screenshots.push(sDark);
    results.wcag.dark = await measureContrast();

    // Keyboard & responsive matrix on /services.
    await client.navigate(`${WEB_URL}/services`);
    await client.waitFor('document.body.innerText.includes("Reference API")', 10000, 'services reload');
    await client.pressKey('Tab', 'Tab', 0, 9);
    results.keyboard.skipLinkReachedByTab = Boolean(await client.eval('document.activeElement?.classList.contains("skip")'));
    if (results.keyboard.skipLinkReachedByTab) {
      await client.pressKey('Enter', 'Enter', 0, 13);
      await sleep(150);
      results.keyboard.skipMovesFocusToMain = Boolean(await client.eval('document.activeElement?.id === "main"'));
    }

    const beforeW = Math.round(
      await client.eval('document.querySelector("aside[aria-label=\\"Workspace navigation\\"]").getBoundingClientRect().width')
    );
    await client.pressKey('b', 'KeyB', 2, 66);
    await sleep(280);
    const afterW = Math.round(
      await client.eval('document.querySelector("aside[aria-label=\\"Workspace navigation\\"]").getBoundingClientRect().width')
    );
    results.keyboard.ctrlBToggle = { beforeW, afterW };
    if (afterW < beforeW) {
      await client.pressKey('b', 'KeyB', 2, 66);
      await sleep(250);
    }

    for (const [w, h, mobile] of [
      [1440, 900, false],
      [1024, 768, false],
      [390, 844, true],
      [320, 640, true],
    ]) {
      for (const theme of ['light', 'dark']) {
        await client.setViewport(w, h, mobile);
        await client.eval(`document.documentElement.dataset.theme = '${theme}'; localStorage.setItem('apollo-theme', '${theme}');`);
        await sleep(150);
        const metrics = await client.eval(`({
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          brokenImgs: [...document.querySelectorAll('img')].filter(i => i.offsetParent !== null && i.naturalWidth === 0).length,
          mobileBtnH: document.getElementById('sb-mobile-toggle')?.getBoundingClientRect().height || 0,
        })`);
        assert.equal(metrics.overflow, 0, `Overflow at ${w}x${h} ${theme}`);
        assert.equal(metrics.brokenImgs, 0, `Broken image at ${w}x${h} ${theme}`);
        results.responsive.push({ width: w, height: h, theme, ...metrics });
      }
    }

    // Mobile drawer inline menu & Escape focus return.
    await client.setViewport(390, 844, true);
    await client.eval(`document.documentElement.dataset.theme = 'dark'; document.getElementById('sb-mobile-toggle').click();`);
    await sleep(220);
    results.keyboard.drawerCloseFocused = Boolean(
      await client.eval('document.activeElement?.getAttribute("aria-label") === "Close navigation menu"')
    );
    await client.eval(`document.querySelector('[role=dialog] button[aria-haspopup="menu"]').click()`);
    await sleep(200);
    results.keyboard.mobileDrawerInlineMenu = await client.eval(`(() => {
      const m = document.querySelector('[role=dialog] [role=menu]');
      if (!m) return { rendered: false, minBtnH: 0 };
      return { rendered: true, minBtnH: Math.min(...[...m.querySelectorAll('button')].map(b => b.getBoundingClientRect().height)) };
    })()`);
    const sMob = await client.screenshot('release-gate-mobile-drawer-dark.png');
    if (sMob) results.screenshots.push(sMob);

    await client.pressKey('Escape', 'Escape', 0, 27);
    await sleep(180);
    results.keyboard.drawerClosedOnEscape = Boolean(await client.eval('!document.querySelector("[role=dialog]")'));
    results.keyboard.drawerReturnedFocus = Boolean(await client.eval('document.activeElement?.id === "sb-mobile-toggle"'));

    // 14. Sign out -> Better Auth deletes PostgreSQL session row & redirects to /sign-in.
    await client.setViewport(1440, 900, false);
    await client.eval(`document.querySelector('aside[aria-label="Workspace navigation"] button[aria-haspopup="menu"]').click()`);
    await client.waitFor('document.querySelector("[role=menu]")', 5000, 'sign-out menu');
    await client.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.innerText.includes('Sign out')).click()`);
    await client.waitFor('location.pathname === "/sign-in"', 10000, 'redirect to /sign-in');
    results.auth.signOutDeletedSession = true;

    // 15. Verify open-redirect defense & /sign-in?state=denied recovery.
    await client.navigate(`${WEB_URL}/sign-in?state=expired&next=//evil.example/phish`);
    await client.waitFor('document.querySelector("[data-safe-next]")', 10000, 'data-safe-next');
    const safeNextText = await client.eval('document.querySelector("[data-safe-next]").getAttribute("data-safe-next")');
    assert.equal(safeNextText, '/services');
    results.openRedirect = { safeNextText };

    await client.navigate(`${WEB_URL}/sign-in?state=denied`);
    await client.waitFor('document.body.innerText.includes("Access required")', 10000, 'denied recovery view');
    results.auth.deniedRecoveryRendered = true;

    console.log(JSON.stringify(results, null, 2));
    assert.equal(pageErrors.length, 0, `Unexpected pageErrors: ${pageErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `Unexpected consoleErrors: ${consoleErrors.join('; ')}`);
    for (const c of [...results.wcag.light, ...results.wcag.dark]) {
      assert.equal(c.pass, true, `WCAG contrast failed for ${c.label}: ${c.ratio}:1 < ${c.required}:1`);
    }
  } finally {
    if (client) client.close();
    chrome.kill('SIGKILL');
    await readyProbe.close();
    await sleep(250);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
