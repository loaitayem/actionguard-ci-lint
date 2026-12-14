'use strict';

/**
 * Report helpers for the browser demo: plain-text Markdown and JSON renderings of an audit result.
 * Every value that came from the pasted file is escaped, so a finding message can never
 * inject Markdown links, images or HTML into a report that the user later pastes elsewhere.
 */

const VERSION = '1.0.0';

function escapeMd(value) {
  return String(value)
    .replace(/\r?\n/g, ' ')
    .replace(/[\\`*_{}[\]<>()#+!|~&]/g, '\\$&');
}

function toJson(result, fileName) {
  return JSON.stringify(
    {
      tool: 'ActionGuard',
      version: VERSION,
      file: fileName || 'workflow.yml',
      counts: result.counts,
      findings: result.findings.map((f) => ({
        ruleId: f.ruleId,
        severity: f.severity,
        category: f.category,
        line: f.line,
        message: f.message,
        help: f.help,
      })),
    },
    null,
    2
  );
}

function toMarkdown(result, fileName) {
  const c = result.counts;
  const out = [];
  out.push('# ActionGuard report');
  out.push('');
  out.push(`File: ${escapeMd(fileName || 'workflow.yml')}`);
  out.push('');
  out.push(`Errors: ${c.error} | Warnings: ${c.warning} | Info: ${c.info}`);
  out.push('');
  if (result.findings.length === 0) {
    out.push('No findings.');
  } else {
    out.push('| Line | Severity | Rule | Finding | Fix |');
    out.push('| --- | --- | --- | --- | --- |');
    for (const f of result.findings) {
      out.push(`| ${f.line} | ${f.severity} | ${f.ruleId} | ${escapeMd(f.message)} | ${escapeMd(f.help)} |`);
    }
  }
  out.push('');
  out.push('Generated locally in the browser by ActionGuard (MIT).');
  return out.join('\n') + '\n';
}

module.exports = { VERSION, escapeMd, toJson, toMarkdown };
