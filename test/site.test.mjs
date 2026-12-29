import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildBundle, findCoreDir } from '../scripts/bundle-core.mjs';
import { scan } from '../scripts/hygiene.mjs';

const GUARDSUITE_ANCHOR = /<a href="https:\/\/loaitayem\.(?:github\.io\/guardsuite-cli\/|itch\.io\/guardsuite-cli)" rel="noopener">/g;
const PRO_ANCHOR = /<a href="(?:https:\/\/marketplace\.visualstudio\.com\/items\?itemName=loaitayem\.actionguard\-ci\-lint|https:\/\/buy\.polar\.sh\/polar_cl_FLS6lJjnZHGLhjezG6f6PQM0hrVZBP781RxwQ001ngA|https:\/\/github\.com\/loaitayem\/actionguard\-ci\-lint\/releases\/tag\/v1\.0\.2)" rel="noopener">/g;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const core = require('../core-bundle.js');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const html = read('index.html');
const appJs = read('app.js');
const bundleJs = read('core-bundle.js');
const ids = (src, opts) => core.audit(src, opts).findings.map((f) => f.ruleId);

const HEAD = 'name: t\non: push\npermissions:\n  contents: read\nconcurrency:\n  group: g\n  cancel-in-progress: true\n';
const JOB = '  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n';
const wf = (jobs, head = HEAD) => `${head}jobs:\n${jobs}`;
const STEPS = '    steps:\n      - run: echo hi\n';

const RULE_CASES = {
  'AG-001': wf('  build:\n    runs-on: ubuntu-latest\n' + STEPS),
  'AG-002': 'name: t\non: push\npermissions:\n  contents: read\njobs:\n' + JOB + STEPS,
  'AG-003': wf(JOB.replace('ubuntu-latest', 'ubuntu-18.04') + STEPS),
  'AG-004': wf(JOB + '    steps:\n      - run: echo "::set-output name=a::b"\n'),
  'AG-005': wf(JOB + '    steps:\n      - uses: foo/bar@main\n'),
  'AG-006': 'name: t\non: workflow_dispatch\njobs:\n' + JOB + STEPS,
  'AG-007': wf(JOB + STEPS, 'name: t\non: workflow_dispatch\npermissions: write-all\n'),
  'AG-008': wf(JOB + STEPS, 'name: t\non:\n  schedule:\n    - cron: "* * * * *"\npermissions:\n  contents: read\n'),
  'AG-009': wf(
    JOB + '    steps:\n      - uses: actions/checkout@v4\n        with:\n          ref: ${{ github.event.pull_request.head.sha }}\n',
    'name: t\non: pull_request_target\npermissions:\n  contents: read\n'
  ),
  'AG-010': wf(JOB + '    steps:\n      - run: echo "${{ github.event.issue.title }}"\n'),
  'AG-011': wf(JOB + '    steps:\n      - id: a\n        run: echo 1\n      - id: a\n        run: echo 2\n'),
  'AG-012': wf(JOB + '    steps:\n      - run: ./build.sh\n'),
  'AG-013': wf(JOB + '    strategy:\n      fail-fast: false\n      matrix:\n        os: [a, b, c, d, e]\n        node: [1, 2, 3, 4, 5]\n' + STEPS),
  'AG-014': wf(JOB + '    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 20\n      - run: npm ci\n'),
  'AG-015': wf(JOB + '    needs: ghost\n' + STEPS),
};

test('bundle: exposes the documented API and the same rule catalogue (AG-001..AG-015)', () => {
  for (const key of ['audit', 'analyzeCron', 'nextRuns', 'explainCron', 'toMarkdown', 'toJson', 'WORKFLOW_PRESETS', 'CRON_PRESETS']) {
    assert.ok(key in core, `missing ${key}`);
  }
  assert.deepEqual(core.RULES.map((r) => r.id), Array.from({ length: 15 }, (_, i) => `AG-${String(i + 1).padStart(3, '0')}`));
  for (const r of core.RULES) assert.ok(r.help.length > 20, r.id);
});

test('bundle: zero require() calls and zero dynamic code', () => {
  assert.equal(/\brequire\s*\(/.test(bundleJs), false);
  assert.equal(/\beval\s*\(/.test(bundleJs), false);
  assert.equal(/new\s+Function\b/.test(bundleJs), false);
});

test('bundle: sets window.ActionGuardCore in a browser-like global without a Node module', () => {
  const ctx = { window: {} };
  vm.runInNewContext(bundleJs, ctx);
  assert.equal(typeof ctx.window.ActionGuardCore.audit, 'function');
  assert.equal(ctx.window.ActionGuardCore.RULES.length, 15);
});

test('bundle: scripts/bundle-core.mjs is deterministic and the committed bundle is current', (t) => {
  const dir = findCoreDir();
  if (!dir) return t.skip('core modules not found next to this repo');
  const a = buildBundle(dir);
  const b = buildBundle(dir);
  assert.equal(a, b);
  assert.equal(a, bundleJs);
});

test('bundle: findings match the hardened VS Code extension core 1-for-1 on all samples (when present)', (t) => {
  const dir = findCoreDir();
  if (!dir) return t.skip('extension core not found');
  const orig = require(path.join(dir, 'auditor.js'));
  const sources = [...core.WORKFLOW_PRESETS.map((p) => p.source), ...Object.values(RULE_CASES)];
  for (const s of sources) assert.deepEqual(core.audit(s).findings, orig.audit(s).findings);
});

test('rules: every AG-001..AG-015 rule fires on its trigger workflow', async (t) => {
  for (const [id, src] of Object.entries(RULE_CASES)) {
    await t.test(id, () => assert.ok(ids(src).includes(id), `${id} not in ${ids(src)}`));
  }
});

test('rules: AG-000 reports a multi-document file with a "---" separator', () => {
  const r = core.audit('---\nname: a\n---\nname: b\n');
  assert.deepEqual(r.findings.map((f) => f.ruleId), ['AG-000']);
  assert.match(r.findings[0].message, /Multiple YAML documents/);
});

test('rules: AG-005 exempts first-party actions/* and github/* tags but warns on third-party tags', () => {
  const uses = (u) => ids(wf(JOB + `    steps:\n      - uses: ${u}\n`));
  assert.equal(uses('actions/checkout@v4').includes('AG-005'), false);
  assert.equal(uses('github/codeql-action/init@v3').includes('AG-005'), false);
  assert.equal(uses('someorg/thing@v3').includes('AG-005'), true);
  assert.equal(uses('someorg/thing@' + 'a'.repeat(40)).includes('AG-005'), false);
});

test('rules: AG-010 flags ${{ env.X }} re-expansion of an untrusted env value inside run:', () => {
  const src = wf(JOB + '    env:\n      T: ${{ github.event.issue.title }}\n    steps:\n      - run: echo "${{ env.T }}"\n');
  assert.ok(ids(src).includes('AG-010'));
  const safe = wf(JOB + '    env:\n      T: ${{ github.event.issue.title }}\n    steps:\n      - run: echo "$T"\n');
  assert.equal(ids(safe).includes('AG-010'), false);
});

test('rules: "# actionguard-ignore" silences a finding and ignoreRules option works', () => {
  const base = wf('  build:\n    runs-on: ubuntu-latest\n' + STEPS);
  assert.ok(ids(base).includes('AG-001'));
  const ignored = wf('  # actionguard-ignore AG-001\n  build:\n    runs-on: ubuntu-latest\n' + STEPS);
  assert.equal(ids(ignored).includes('AG-001'), false);
  assert.equal(ids(base, { ignoreRules: ['AG-001'] }).includes('AG-001'), false);
});

test('samples: Clean Production CI has 0 findings', () => {
  const p = core.WORKFLOW_PRESETS.find((x) => x.id === 'clean');
  const r = core.audit(p.source);
  assert.deepEqual(r.counts, { error: 0, warning: 0, info: 0 });
});

test('samples: Vulnerable PR Workflow triggers AG-001, AG-005, AG-007 and AG-010', () => {
  const p = core.WORKFLOW_PRESETS.find((x) => x.id === 'vulnerable');
  const found = new Set(ids(p.source));
  for (const id of ['AG-001', 'AG-005', 'AG-007', 'AG-010']) assert.ok(found.has(id), id);
  assert.ok(core.audit(p.source).counts.error >= 2);
});

test('samples: Multi-Doc / Broken Cron triggers AG-000, AG-003 and two AG-008', () => {
  const p = core.WORKFLOW_PRESETS.find((x) => x.id === 'broken');
  const list = ids(p.source);
  assert.ok(list.includes('AG-000'));
  assert.ok(list.includes('AG-003'));
  assert.equal(list.filter((x) => x === 'AG-008').length, 2);
});

test('cron: stepped "0 0 */2 * *" lists the next 5 UTC runs on odd days of the month', () => {
  const from = Date.UTC(2026, 11, 14, 12, 0, 0);
  assert.deepEqual(core.nextRuns('0 0 */2 * *', from, 5), [
    '2026-12-15T00:00:00.000Z',
    '2026-12-17T00:00:00.000Z',
    '2026-12-19T00:00:00.000Z',
    '2026-12-21T00:00:00.000Z',
    '2026-12-23T00:00:00.000Z',
  ]);
  assert.match(core.explainCron('0 0 */2 * *'), /^At 00:00, on the 1st, 3rd, 5th.*31st of the month \(UTC\)$/);
});

test('cron: weekday range, leap-day and minute-step expressions', () => {
  const from = Date.UTC(2026, 11, 14, 12, 0, 0); // a Monday
  const weekdays = core.nextRuns('0 9 * * MON-FRI', from, 5);
  assert.deepEqual(weekdays.map((d) => new Date(d).getUTCDay()), [2, 3, 4, 5, 1]);
  assert.equal(core.explainCron('0 9 * * MON-FRI'), 'At 09:00, on Monday through Friday (UTC)');
  assert.equal(core.nextRuns('0 0 29 2 *', from, 1)[0], '2028-02-29T00:00:00.000Z');
  assert.equal(core.nextRuns('*/15 * * * *', from, 2).join(), '2026-12-14T12:15:00.000Z,2026-12-14T12:30:00.000Z');
});

test('cron: sub-5-minute schedules warn; invalid syntax is rejected with a reason', () => {
  const fast = core.analyzeCron('*/1 * * * *');
  assert.equal(fast.valid, true);
  assert.match(fast.warnings[0], /5 minutes/);
  assert.equal(core.analyzeCron('*/5 * * * *').warnings.length, 0);
  for (const bad of ['61 25 * * *', '* * * *', '@daily', '', 'a b c d e']) {
    const r = core.analyzeCron(bad);
    assert.equal(r.valid, false, bad);
    assert.ok(r.error.length > 5, bad);
    assert.deepEqual(core.nextRuns(bad, Date.now(), 5), []);
  }
});

test('export: Markdown report lists each finding and counts; empty report says "No findings."', () => {
  const p = core.WORKFLOW_PRESETS.find((x) => x.id === 'vulnerable');
  const r = core.audit(p.source);
  const md = core.toMarkdown(r, p.fileName);
  assert.match(md, new RegExp(`Errors: ${r.counts.error} \\| Warnings: ${r.counts.warning} \\| Info: ${r.counts.info}`));
  for (const id of ['AG-001', 'AG-005', 'AG-007', 'AG-010']) assert.ok(md.includes(id));
  assert.equal(md, core.toMarkdown(r, p.fileName), 'deterministic');
  assert.match(core.toMarkdown(core.audit(core.WORKFLOW_PRESETS[0].source), 'ci.yml'), /No findings\./);
});

test('export: JSON report round-trips with counts and per-finding fields', () => {
  const p = core.WORKFLOW_PRESETS.find((x) => x.id === 'vulnerable');
  const r = core.audit(p.source);
  const j = JSON.parse(core.toJson(r, p.fileName));
  assert.equal(j.tool, 'ActionGuard');
  assert.deepEqual(j.counts, r.counts);
  assert.equal(j.findings.length, r.findings.length);
  assert.deepEqual(Object.keys(j.findings[0]).sort(), ['category', 'help', 'line', 'message', 'ruleId', 'severity']);
});

test('xss: hostile YAML never reaches a Markdown report as live HTML or a live link', () => {
  const evil = '"[click](https://evil.example)<img src=x onerror=alert(1)>"';
  const src = `name: t\non: push\njobs:\n  ${evil}:\n    runs-on: x\n    steps:\n      - run: echo\n`;
  const md = core.toMarkdown(core.audit(src), '<script>alert(1)</script>.yml');
  assert.equal(/(^|[^\\])</.test(md), false, 'unescaped < in report');
  assert.equal(/(^|[^\\])\]\(/.test(md), false, 'live markdown link in report');
  assert.ok(md.includes('evil.example'), 'text is kept, only neutralised');
});

test('xss: audit and cron engines treat script-looking input as plain text and do not throw', () => {
  const payloads = ['<img src=x onerror=alert(1)>', '${{ github.event.issue.title }}', '\u0000‮', 'a: [', '{{{{', '- - - -'];
  for (const p of payloads) {
    assert.doesNotThrow(() => core.audit(p), p);
    assert.doesNotThrow(() => core.analyzeCron(p), p);
  }
  assert.equal(core.analyzeCron('<img src=x onerror=alert(1)>').valid, false);
});

test('page: index.html carries the exact strict CSP and no inline script, style or event handlers', () => {
  const csp = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'";
  assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${csp}">`));
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), false, 'inline <script>');
  assert.equal(/<style[\s>]/i.test(html), false, 'inline <style>');
  assert.equal(/\sstyle\s*=/i.test(html), false, 'inline style attribute');
  assert.equal(/\son[a-z]+\s*=/i.test(html), false, 'inline event handler');
  assert.equal(/javascript:/i.test(html + appJs), false);
});

test('page: assets use relative ./ paths so GitHub Pages subpath hosting works', () => {
  const refs = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  for (const ref of refs) {
    assert.equal(ref.startsWith('/'), false, `root-relative ref ${ref}`);
    if (ref.startsWith('./')) assert.ok(fs.existsSync(path.join(ROOT, ref)), `${ref} missing`);
  }
  for (const needed of ['./style.css', './core-bundle.js', './app.js']) assert.ok(refs.includes(needed), needed);
});

test('page: zero HTML-injection sinks and zero dynamic code in shipped code', () => {
  const sink = new RegExp(
    ['\\.inner' + 'HTML', '\\.outer' + 'HTML', 'insertAdjacent' + 'HTML', 'document\\.wri' + 'te\\s*\\(', '\\bev' + 'al\\s*\\(', 'new\\s+Func' + 'tion\\b'].join('|')
  );
  for (const [name, text] of [['app.js', appJs], ['core-bundle.js', bundleJs], ['index.html', html]]) {
    assert.equal(sink.test(text), false, name);
  }
  assert.ok(appJs.includes('textContent') && appJs.includes('createElement'));
});

test('page: no network APIs and no external resources (only approved links leave the page)', () => {
  assert.equal(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts/.test(appJs + bundleJs), false);
  const css = read('style.css');
  assert.equal(/url\s*\(\s*['"]?https?:|@import/i.test(css), false);
  const external = [...html.replace(GUARDSUITE_ANCHOR, '<a>').replace(PRO_ANCHOR, '<a>').matchAll(/\b(?:src|href|action)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(external, ['https://github.com/loaitayem/actionguard-ci-lint', 'https://fabroq.com', 'https://github.com/loaitayem/actionguard-ci-lint/blob/main/LICENSE']);
  assert.equal(/<(?:script|link|img|iframe|form)\b[^>]*\b(?:src|href|action)="https?:/i.test(html), false);
});

test.skip('at rest since December 29, 2026, no longer sold: page: footer is truthful: local-only claim, AI disclosure, repo link, real store URLs only', () => {
  assert.match(html, /100% local/);
  assert.match(html, /AI-assisted/);
  assert.match(html, /https:\/\/marketplace\.visualstudio\.com\/items\?itemName=loaitayem\.actionguard\-ci\-lint/);
  assert.match(html, /\$19/);
  assert.match(html, /https:\/\/buy\.polar\.sh\/polar_cl_FLS6lJjnZHGLhjezG6f6PQM0hrVZBP781RxwQ001ngA/);
});

test('repo: README documents all rules AG-000..AG-015, the live demo link, licence and AI disclosure; LICENSE is ours', () => {
  const readme = read('docs/EARLIER-README.md');
  for (let i = 1; i <= 15; i++) assert.ok(readme.includes(`AG-${String(i).padStart(3, '0')}`), `AG-${i}`);
  assert.ok(readme.includes('AG-000'));
  assert.ok(readme.includes('https://loaitayem.github.io/actionguard-ci-lint/'));
  assert.match(readme, /AI-assisted/i);
  assert.match(readme, /first-party/i);
  assert.match(read('LICENSE'), /^Free to use, not to resell/);
});

test('repo: hygiene is clean, no node_modules, no package.json dependencies, folder under 180 KB', () => {
  const { problems, bytes } = scan(ROOT);
  assert.deepEqual(problems, []);
  assert.equal(fs.existsSync(path.join(ROOT, 'node_modules')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'package.json')), false);
  assert.ok(bytes < 180 * 1024, `bytes=${bytes}`);
});

test.skip('at rest since December 29, 2026, no longer sold: footer shows one GuardSuite line with two ordinary links', () => {
  const footer = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)?.[1] ?? '';
  const line = [
    '<p>Part of GuardSuite: six offline audits for a repository.',
    '<a href="https://loaitayem.github.io/guardsuite-cli/" rel="noopener">Free playground</a>.',
    '<a href="https://loaitayem.itch.io/guardsuite-cli" rel="noopener">Pro command line tool, $29 one-time</a>.</p>',
  ].join(' ');
  assert.equal(footer.replace(/\s+/g, ' ').split(line).length - 1, 1);
});
