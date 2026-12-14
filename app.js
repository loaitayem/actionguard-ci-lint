/* ActionGuard browser demo. All DOM is built with createElement + textContent; no HTML strings, no dynamic code. */
(function () {
  'use strict';
  var core = window.ActionGuardCore;
  var MAX_CHARS = 200000;

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  /* ---------- Tabs ---------- */
  var tabs = [
    { tab: $('tab-audit'), panel: $('panel-audit') },
    { tab: $('tab-cron'), panel: $('panel-cron') },
  ];
  function selectTab(index) {
    tabs.forEach(function (t, i) {
      var on = i === index;
      t.tab.classList.toggle('active', on);
      t.tab.setAttribute('aria-selected', on ? 'true' : 'false');
      t.panel.hidden = !on;
    });
  }
  tabs.forEach(function (t, i) { t.tab.addEventListener('click', function () { selectTab(i); }); });

  /* ---------- Workflow auditor ---------- */
  var input = $('yaml-input');
  var currentFile = 'workflow.yml';
  var lastResult = null;

  function sourceLine(text, line) {
    var lines = text.split(/\r\n|\r|\n/);
    return (lines[line - 1] || '').trim();
  }

  function renderAudit() {
    var text = input.value;
    var note = $('size-note');
    if (text.length > MAX_CHARS) {
      text = text.slice(0, MAX_CHARS);
      note.textContent = 'Input is larger than ' + MAX_CHARS + ' characters; only the first ' + MAX_CHARS + ' are audited.';
      note.hidden = false;
    } else {
      note.hidden = true;
    }
    var result = core.audit(text);
    lastResult = result;

    $('badge-error').textContent = plural(result.counts.error, 'Error');
    $('badge-warning').textContent = plural(result.counts.warning, 'Warning');
    $('badge-info').textContent = result.counts.info + ' Info';

    var body = $('findings-body');
    clear(body);
    var empty = $('findings-empty');
    var table = $('findings-table');
    if (text.trim() === '') {
      table.hidden = true;
      empty.hidden = false;
      empty.textContent = 'Paste a workflow file or pick a sample to begin.';
      $('summary-text').textContent = '';
    } else if (!result.isWorkflow && result.findings.length === 0) {
      table.hidden = true;
      empty.hidden = false;
      empty.textContent = 'This does not look like a GitHub Actions workflow (no on: and jobs: keys), so no rules ran.';
      $('summary-text').textContent = '';
    } else if (result.findings.length === 0) {
      table.hidden = true;
      empty.hidden = false;
      empty.textContent = 'No findings. All 15 rules passed.';
      $('summary-text').textContent = 'Clean';
    } else {
      table.hidden = false;
      empty.hidden = true;
      $('summary-text').textContent = plural(result.findings.length, 'finding');
      result.findings.forEach(function (f) {
        var tr = el('tr');
        tr.appendChild(el('td', 'ln', f.line));
        var sev = el('td');
        sev.appendChild(el('span', 'sev ' + f.severity, f.severity));
        tr.appendChild(sev);
        tr.appendChild(el('td', 'rule', f.ruleId));
        var detail = el('td');
        detail.appendChild(el('div', 'msg', f.message));
        detail.appendChild(el('div', 'fix', 'Fix: ' + f.help));
        var src = sourceLine(text, f.line);
        if (src) detail.appendChild(el('code', 'src', src));
        tr.appendChild(detail);
        body.appendChild(tr);
      });
    }
    $('md-preview').textContent = core.toMarkdown(result, currentFile);
  }

  input.addEventListener('input', function () { currentFile = 'workflow.yml'; renderAudit(); });

  document.querySelectorAll('[data-preset]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-preset');
      var preset = core.WORKFLOW_PRESETS.filter(function (p) { return p.id === id; })[0];
      if (!preset) return;
      input.value = preset.source;
      currentFile = preset.fileName;
      renderAudit();
    });
  });

  /* ---------- Export ---------- */
  function setStatus(message) { $('export-status').textContent = message; }

  function download(name, mime, content) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = el('a');
    a.href = url;
    a.download = name;
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    setStatus('Downloaded ' + name);
  }

  function reportBase() { return currentFile.replace(/\.ya?ml$/i, '') || 'workflow'; }

  $('btn-download-md').addEventListener('click', function () {
    if (!lastResult) renderAudit();
    download('actionguard-' + reportBase() + '.md', 'text/markdown', core.toMarkdown(lastResult, currentFile));
  });
  $('btn-download-json').addEventListener('click', function () {
    if (!lastResult) renderAudit();
    download('actionguard-' + reportBase() + '.json', 'application/json', core.toJson(lastResult, currentFile));
  });

  function fallbackCopy(text) {
    var ta = el('textarea');
    ta.value = text;
    ta.className = 'sr-only';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  $('btn-copy-md').addEventListener('click', function () {
    if (!lastResult) renderAudit();
    var text = core.toMarkdown(lastResult, currentFile);
    function done(ok) { setStatus(ok ? 'Markdown copied to clipboard' : 'Copy was blocked by the browser; select the preview text and copy it manually.'); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
    } else {
      done(fallbackCopy(text));
    }
  });

  /* ---------- Cron debugger ---------- */
  var cronInput = $('cron-input');

  function renderCron() {
    var expr = cronInput.value;
    var status = $('cron-status');
    var explain = $('cron-explain');
    var warnings = $('cron-warnings');
    var runs = $('cron-next');
    clear(warnings);
    clear(runs);
    var a = core.analyzeCron(expr);
    if (!a.valid) {
      status.className = 'status bad';
      status.textContent = 'Invalid: ' + a.error;
      explain.textContent = '';
      return;
    }
    status.className = 'status ok';
    status.textContent = 'Valid 5-field cron expression';
    explain.textContent = core.explainCron(expr);
    a.warnings.forEach(function (w) { warnings.appendChild(el('li', null, w)); });
    var next = core.nextRuns(expr, Date.now(), 5);
    if (next.length === 0) runs.appendChild(el('li', null, 'No upcoming runs.'));
    next.forEach(function (iso) { runs.appendChild(el('li', null, iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC'))); });
  }

  cronInput.addEventListener('input', renderCron);
  document.querySelectorAll('[data-cron]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      cronInput.value = btn.getAttribute('data-cron');
      renderCron();
    });
  });

  /* ---------- Boot ---------- */
  input.value = core.WORKFLOW_PRESETS[0].source;
  currentFile = core.WORKFLOW_PRESETS[0].fileName;
  renderAudit();
  renderCron();
})();
