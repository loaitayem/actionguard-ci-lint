#!/usr/bin/env node
/**
 * Headless Chrome end-to-end check for the ActionGuard browser demo.
 *
 * - Serves this folder on 127.0.0.1 (ephemeral ports) at "/" and at "/actionguard-ci-lint/"
 *   to prove relative asset paths survive GitHub Pages project-path hosting.
 * - Launches macOS Google Chrome --headless=new with a fresh temp profile and talks to it over the
 *   DevTools Protocol using Node's built-in WebSocket (no npm packages).
 * - Runs 6 user flows per mount and fails on any console error, uncaught page exception,
 *   failed or >= 400 network request, or request to a non-local origin.
 * - Always kills Chrome and deletes the temp profile in `finally`.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME_PATH = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = {
  'index.html': 'text/html; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'core-bundle.js': 'text/javascript; charset=utf-8',
  'style.css': 'text/css; charset=utf-8',
};

function serve(mount) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (!url.pathname.startsWith(mount)) {
      res.writeHead(404).end('not found');
      return;
    }
    const rel = url.pathname.slice(mount.length) || 'index.html';
    const type = FILES[rel];
    if (!type) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(fs.readFileSync(path.join(ROOT, rel)));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForDevTools(port, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const page = (await res.json()).find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {
      // Chrome still starting
    }
    await sleep(150);
  }
  throw new Error(`Chrome DevTools not ready on port ${port}`);
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.handlers.get(msg.method) || []) fn(msg.params);
      }
    });
  }
  on(method, fn) {
    this.handlers.set(method, [...(this.handlers.get(method) || []), fn]);
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(`Runtime exception: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    return res.result.value;
  }
  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

/** The six user flows, evaluated inside the page. Each returns plain data that is asserted in Node. */
const FLOWS = {
  load: `(() => ({
    title: document.title,
    csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]').content,
    core: typeof window.ActionGuardCore,
    findingRows: document.querySelectorAll('#findings-body tr').length,
    cronRuns: document.querySelectorAll('#cron-next li').length,
  }))()`,
  clean: `(async () => {
    document.querySelector('[data-preset="vulnerable"]').click();
    document.querySelector('[data-preset="clean"]').click();
    await new Promise((r) => setTimeout(r, 50));
    return {
      errors: document.getElementById('badge-error').textContent,
      warnings: document.getElementById('badge-warning').textContent,
      info: document.getElementById('badge-info').textContent,
      empty: document.getElementById('findings-empty').textContent,
      emptyHidden: document.getElementById('findings-empty').hidden,
      rows: document.querySelectorAll('#findings-body tr').length,
    };
  })()`,
  vulnerable: `(async () => {
    document.querySelector('[data-preset="vulnerable"]').click();
    await new Promise((r) => setTimeout(r, 50));
    const rows = [...document.querySelectorAll('#findings-body tr')];
    return {
      rules: rows.map((r) => r.querySelector('.rule').textContent),
      lines: rows.map((r) => r.querySelector('.ln').textContent),
      firstFix: rows[0].querySelector('.fix').textContent,
      source: rows.map((r) => (r.querySelector('.src') || {}).textContent || ''),
      errors: document.getElementById('badge-error').textContent,
      tableHidden: document.getElementById('findings-table').hidden,
    };
  })()`,
  cron: `(async () => {
    document.getElementById('tab-cron').click();
    document.querySelector('[data-cron="0 0 */2 * *"]').click();
    await new Promise((r) => setTimeout(r, 50));
    const stepped = {
      value: document.getElementById('cron-input').value,
      status: document.getElementById('cron-status').textContent,
      explain: document.getElementById('cron-explain').textContent,
      runs: [...document.querySelectorAll('#cron-next li')].map((li) => li.textContent),
      panelVisible: !document.getElementById('panel-cron').hidden,
      auditHidden: document.getElementById('panel-audit').hidden,
    };
    document.querySelector('[data-cron="*/1 * * * *"]').click();
    const fast = [...document.querySelectorAll('#cron-warnings li')].map((li) => li.textContent);
    const input = document.getElementById('cron-input');
    input.value = '61 25 * * *';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const bad = { status: document.getElementById('cron-status').textContent, runs: document.querySelectorAll('#cron-next li').length };
    document.getElementById('tab-audit').click();
    return { stepped, fast, bad };
  })()`,
  multiDoc: `(async () => {
    const input = document.getElementById('yaml-input');
    input.value = '---\\nname: a\\n---\\nname: b\\n';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    const rows = [...document.querySelectorAll('#findings-body tr')];
    return { rules: rows.map((r) => r.querySelector('.rule').textContent), text: rows.map((r) => r.textContent).join('|') };
  })()`,
  exportMd: `(async () => {
    document.querySelector('[data-preset="vulnerable"]').click();
    const blobs = [];
    const orig = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b) => { blobs.push(b); return orig(b); };
    await new Promise((r) => setTimeout(r, 50));
    const preview = document.getElementById('md-preview').textContent;
    document.getElementById('btn-copy-md').click();
    await new Promise((r) => setTimeout(r, 400));
    const copyStatus = document.getElementById('export-status').textContent;
    let clipboard = null;
    try { clipboard = await navigator.clipboard.readText(); } catch (e) { clipboard = 'unreadable'; }
    document.getElementById('btn-download-md').click();
    const mdStatus = document.getElementById('export-status').textContent;
    document.getElementById('btn-download-json').click();
    const jsonStatus = document.getElementById('export-status').textContent;
    const mdBlob = blobs[0], jsonBlob = blobs[1];
    return {
      preview, copyStatus, clipboard, mdStatus, jsonStatus,
      blobCount: blobs.length,
      mdType: mdBlob.type, mdText: await mdBlob.text(),
      jsonType: jsonBlob.type, json: JSON.parse(await jsonBlob.text()),
    };
  })()`,
  xss: `(async () => {
    window.__pwned = 0;
    const input = document.getElementById('yaml-input');
    const evil = '<img src=x onerror=window.__pwned=1>';
    input.value = 'name: t\\non: push\\njobs:\\n  "' + evil + '[click](https://evil.example)":\\n    runs-on: x\\n    steps:\\n      - uses: ' + evil + '@main\\n';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const cron = document.getElementById('cron-input');
    cron.value = evil;
    cron.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    return {
      pwned: window.__pwned,
      imgs: document.querySelectorAll('img').length,
      links: [...document.querySelectorAll('a')].map((a) => a.href),
      shown: document.getElementById('findings-body').textContent.includes('<img src=x'),
      cronStatus: document.getElementById('cron-status').textContent,
    };
  })()`,
};

async function runMount(cdp, url, label, state) {
  await cdp.send('Page.navigate', { url });
  await sleep(900);
  const out = { label, url, flows: [] };
  const ok = (name) => out.flows.push(name);

  const load = await cdp.evaluate(FLOWS.load);
  assert.match(load.title, /ActionGuard/, `${label} title`);
  assert.equal(load.core, 'object', `${label}: core-bundle.js failed to load`);
  assert.ok(load.csp.includes("connect-src 'none'") && load.csp.includes("script-src 'self'"), `${label} csp`);
  assert.equal(load.findingRows, 0, `${label}: default sample should be clean`);
  assert.equal(load.cronRuns, 5);
  ok('page-loads-with-relative-assets');

  const clean = await cdp.evaluate(FLOWS.clean);
  assert.deepEqual([clean.errors, clean.warnings, clean.info], ['0 Errors', '0 Warnings', '0 Info']);
  assert.equal(clean.rows, 0);
  assert.match(clean.empty, /No findings/);
  assert.equal(clean.emptyHidden, false);
  ok('flow-1-clean-sample');

  const vuln = await cdp.evaluate(FLOWS.vulnerable);
  for (const id of ['AG-001', 'AG-005', 'AG-007', 'AG-010']) assert.ok(vuln.rules.includes(id), `${label} missing ${id}: ${vuln.rules}`);
  assert.match(vuln.firstFix, /^Fix: /);
  assert.ok(vuln.source.some((s) => s.includes('github.event.pull_request.title')), 'source snippet shown');
  assert.equal(vuln.tableHidden, false);
  assert.match(vuln.errors, /^[2-9] Errors$/);
  ok('flow-2-vulnerable-sample-AG-001-005-007-010');

  const cron = await cdp.evaluate(FLOWS.cron);
  assert.equal(cron.stepped.status, 'Valid 5-field cron expression');
  assert.match(cron.stepped.explain, /^At 00:00, on the 1st, 3rd, 5th.*31st of the month \(UTC\)$/);
  assert.equal(cron.stepped.runs.length, 5);
  for (const r of cron.stepped.runs) assert.match(r, /^\d{4}-\d{2}-\d{2} 00:00:00 UTC$/);
  const days = cron.stepped.runs.map((r) => Number(r.slice(8, 10)));
  for (const d of days) assert.equal(d % 2, 1, `${label}: stepped */2 day ${d} must be odd`);
  assert.equal(cron.stepped.panelVisible, true);
  assert.equal(cron.stepped.auditHidden, true);
  assert.ok(cron.fast.some((w) => /5 minutes/.test(w)), 'sub-5-minute warning');
  assert.match(cron.bad.status, /^Invalid: /);
  assert.equal(cron.bad.runs, 0);
  ok('flow-3-stepped-cron-explainer');

  const multi = await cdp.evaluate(FLOWS.multiDoc);
  assert.deepEqual(multi.rules, ['AG-000']);
  assert.match(multi.text, /Multiple YAML documents/);
  ok('flow-4-invalid-yaml-multi-document-error');

  const ex = await cdp.evaluate(FLOWS.exportMd);
  assert.match(ex.preview, /^# ActionGuard report/);
  assert.ok(ex.preview.includes('AG-010'));
  assert.ok(/copied to clipboard/.test(ex.copyStatus) || /blocked by the browser/.test(ex.copyStatus), `copy status: ${ex.copyStatus}`);
  if (/copied/.test(ex.copyStatus) && ex.clipboard !== 'unreadable') assert.equal(ex.clipboard, ex.preview);
  assert.equal(ex.blobCount, 2);
  assert.match(ex.mdType, /^text\/markdown/);
  assert.equal(ex.mdText, ex.preview);
  assert.match(ex.jsonType, /^application\/json/);
  assert.equal(ex.json.tool, 'ActionGuard');
  assert.ok(ex.json.findings.some((f) => f.ruleId === 'AG-007'));
  assert.match(ex.mdStatus, /Downloaded actionguard-pr-check\.md/);
  assert.match(ex.jsonStatus, /Downloaded actionguard-pr-check\.json/);
  state.clipboardWorked ||= /copied/.test(ex.copyStatus) && ex.clipboard === ex.preview;
  ok('flow-5-markdown-copy-and-json-markdown-export');

  const xss = await cdp.evaluate(FLOWS.xss);
  assert.equal(xss.pwned, 0, 'script executed from untrusted input');
  assert.equal(xss.imgs, 0, 'untrusted <img> became a DOM element');
  assert.deepEqual(xss.links, [
    'https://github.com/loaitayem/actionguard-ci-lint',
    'https://loaitayem.github.io/guardsuite-cli/',
    'https://loaitayem.itch.io/guardsuite-cli',
  ]);
  assert.equal(xss.shown, true, 'payload should be shown as plain text');
  assert.match(xss.cronStatus, /^Invalid: /);
  ok('flow-6-xss-payload-rendered-as-text');
  return out;
}

async function run() {
  assert.ok(fs.existsSync(CHROME_PATH), `Chrome not found at ${CHROME_PATH}`);
  const rootServer = await serve('/');
  const subServer = await serve('/actionguard-ci-lint/');
  const rootPort = rootServer.address().port;
  const subPort = subServer.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'actionguard-chrome-'));
  const debugPort = 43000 + Math.floor(Math.random() * 10000);
  let chrome = null;
  let cdp = null;
  try {
    chrome = spawn(
      CHROME_PATH,
      ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
        `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank'],
      { stdio: 'ignore' }
    );
    const page = await waitForDevTools(debugPort);
    cdp = new Cdp(page.webSocketDebuggerUrl);
    const consoleErrors = [];
    const pageErrors = [];
    const failedRequests = [];
    const foreignRequests = [];
    const origins = [`http://127.0.0.1:${rootPort}/`, `http://127.0.0.1:${subPort}/`];
    for (const d of ['Page', 'Runtime', 'Log', 'Network']) await cdp.send(`${d}.enable`);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {}); // headless pages are unfocused; real clipboard writes need focus
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
    for (const o of origins) {
      await cdp.send('Browser.grantPermissions', { origin: o.slice(0, -1), permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }).catch(() => {});
    }
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error' || p.type === 'assert') consoleErrors.push(p.args.map((a) => a.value ?? a.description).join(' '));
    });
    cdp.on('Runtime.exceptionThrown', (p) => pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text));
    cdp.on('Log.entryAdded', (p) => { if (p.entry?.level === 'error') consoleErrors.push(`${p.entry.text} ${p.entry.url || ''}`); });
    const urls = new Map();
    cdp.on('Network.requestWillBeSent', (p) => {
      const u = p.request.url;
      urls.set(p.requestId, u);
      if (!origins.some((o) => u.startsWith(o)) && !/^(data:|blob:|about:blank)/.test(u)) foreignRequests.push(u);
    });
    cdp.on('Network.responseReceived', (p) => { if (p.response.status >= 400) failedRequests.push(`${p.response.status} ${p.response.url}`); });
    cdp.on('Network.loadingFailed', (p) => {
      const u = urls.get(p.requestId) || '';
      if (!u.startsWith('blob:')) failedRequests.push(`${p.errorText} ${u}`); // blob: = the denied download, not a network request
    });

    const state = { clipboardWorked: false };
    const results = [];
    results.push(await runMount(cdp, `http://127.0.0.1:${rootPort}/`, 'root mount /', state));
    results.push(await runMount(cdp, `http://127.0.0.1:${subPort}/actionguard-ci-lint/`, 'subpath mount /actionguard-ci-lint/', state));

    assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(failedRequests, [], `failed requests: ${failedRequests.join('; ')}`);
    assert.deepEqual(foreignRequests, [], `non-local requests: ${foreignRequests.join('; ')}`);

    console.log(JSON.stringify({
      ok: true,
      mounts: results.map((r) => ({ label: r.label, url: r.url, flowsPassed: r.flows.length, flows: r.flows })),
      flowsPerMount: results[0].flows.length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      failedRequests: failedRequests.length,
      nonLocalRequests: foreignRequests.length,
      realClipboardRoundTrip: state.clipboardWorked,
    }, null, 2));
  } finally {
    if (cdp) cdp.close();
    if (chrome && !chrome.killed) chrome.kill('SIGKILL');
    rootServer.close();
    subServer.close();
    await sleep(300);
    fs.rmSync(profile, { recursive: true, force: true });
    assert.equal(fs.existsSync(profile), false, 'temp Chrome profile must be deleted');
  }
}

run().catch((err) => {
  console.error('verify-chrome failed:', err);
  process.exit(1);
});
