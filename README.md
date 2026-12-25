# ActionGuard - GitHub Actions & Cron Auditor (browser demo)

**Live demo: https://loaitayem.github.io/actionguard-ci-lint/**

Paste a `.github/workflows/*.yml` file or a 5-field cron expression and get instant findings, a plain-English schedule explanation and the exact next 5 UTC runs. Everything runs in your browser: your text is never uploaded, and the page's Content-Security-Policy (`connect-src 'none'`) means it cannot make network requests even by mistake.

This is the try-before-you-install companion to the ActionGuard VS Code extension. The browser demo and the extension share the same audit core (the same parser, cron engine and rule set).

## In VS Code: free and Pro

The free extension shows all 15 rules as squiggles while you edit a workflow, explains any `cron:` line in plain English with its next five UTC runs, and never contacts a server.

**ActionGuard Pro, $19 once** adds the repository-wide view:
- one audit over every workflow in the workspace, with a 0 to 100 health score and an estimate of runner minutes at risk (an estimate, not billing data);
- fix previews as exact diffs (`timeout-minutes`, `permissions: contents: read`, `concurrency`, `::set-output` to `$GITHUB_OUTPUT`); your files are never edited for you;
- SARIF, Markdown and CSV exports.

[Install ActionGuard from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=loaitayem.actionguard-ci-lint) · [Buy Pro ($19, one-time)](https://buy.polar.sh/polar_cl_FLS6lJjnZHGLhjezG6f6PQM0hrVZBP781RxwQ001ngA). Pro activation needs extension version 1.0.2 or later; until the Marketplace shows it, install the [1.0.2 file from Releases](https://github.com/loaitayem/actionguard-ci-lint/releases/tag/v1.0.2) with Install from VSIX. Then run **ActionGuard: Activate / Manage Pro License** and paste the key from your receipt. The only network call Pro makes is the license check with Polar.

## What it does

- **Workflow Auditor**: 3 one-click samples, live Errors / Warnings / Info counts, a per-line findings table with the fix for each rule, and Markdown (copy or download) and JSON (download) export.
- **Cron Debugger**: strict 5-field validation (ranges, steps, lists, `JAN-DEC`, `MON-FRI`), explanation, next 5 UTC runs, and a warning for schedules faster than GitHub's 5-minute minimum.

## Rules

| Id | Category | What it catches |
| --- | --- | --- |
| AG-000 | Reliability | YAML problem, including a multi-document file (`---`); only the first document is read |
| AG-001 | Reliability | Job without `timeout-minutes` (default is 360) |
| AG-002 | Cost Control | No `concurrency` group on push / pull_request workflows |
| AG-003 | Reliability | Retired runner labels (`ubuntu-18.04`, `ubuntu-20.04`, `macos-11`, `macos-12`, `windows-2019`, ...) |
| AG-004 | Reliability | Deprecated `::set-output`, `::save-state`, `::set-env`, `::add-path` |
| AG-005 | Supply-Chain Hygiene | Actions pinned to a branch or a movable tag instead of a commit SHA (first-party `actions/*` and `github/*` version tags like `actions/checkout@v4` are exempt; third-party tags are warnings) |
| AG-006 | Supply-Chain Hygiene | No explicit least-privilege `permissions:` block |
| AG-007 | Supply-Chain Hygiene | `permissions: write-all` |
| AG-008 | Reliability | Invalid cron, unquoted leading `*`, or faster than 5 minutes |
| AG-009 | Supply-Chain Hygiene | `pull_request_target` combined with checkout of the PR head |
| AG-010 | Supply-Chain Hygiene | Untrusted `github.event` fields, workflow `inputs`, or env values re-expanded as `${{ env.X }}` inside `run:` (read `$X` instead) |
| AG-011 | Reliability | Duplicate step ids in a job |
| AG-012 | Reliability | Repo scripts or local actions before `actions/checkout`; duplicate checkouts |
| AG-013 | Cost Control | Matrix over 20 combinations, or large matrix with `fail-fast: false` |
| AG-014 | Cost Control | Node / Python / Java / Go / Rust setup without dependency caching |
| AG-015 | Reliability | `needs:` pointing at an unknown job, or a circular dependency |

Silence a finding with `# actionguard-ignore AG-010` on the same line or the line above, or `# actionguard-ignore-file AG-014`.

## Limits

- The YAML reader is a purpose-built subset parser (block and flow maps and sequences, block scalars, comments). Anchors and aliases are not expanded. A multi-document file is reported as AG-000.
- Cron follows standard semantics: if both day-of-month and day-of-week are restricted, either may match. All times are UTC.
- Findings are static advice, not a guarantee. Review them before changing a workflow.

## ActionGuard for VS Code

The extension runs the same 15 rules as you type. **Free**: offline diagnostics and the cron hover explainer. **Pro ($19, one-time)**: workspace-wide audit with a health score, safe auto-fix diff preview, and SARIF / Markdown / CSV export. VS Code extension packaging is ready; the Marketplace listing link will be added here upon release.

## Run it locally

No build step and no dependencies. Serve the folder with any static server, for example:

```sh
python3 -m http.server 8080
# open http://127.0.0.1:8080/
```

All asset paths are relative (`./app.js`), so the site also works under a GitHub Pages project path such as `/actionguard-ci-lint/`.

## Develop and test

Requires Node 22 or newer for the tests; Google Chrome for the browser check.

```sh
node --test test/site.test.mjs      # unit, security and hygiene tests
node test/verify-chrome.mjs         # headless Chrome end-to-end, at / and at /actionguard-ci-lint/
node scripts/hygiene.mjs            # prints HYGIENE_CLEAN
node scripts/bundle-core.mjs        # regenerate core-bundle.js (needs the extension's src/core, see script header)
```

`core-bundle.js` is generated from the extension's audit core plus `src/report.js` and `src/presets.js`. It has no `require()` calls, `eval` or dynamic code. All page DOM is built with `createElement` and `textContent`; the code never assigns HTML strings, so pasted text like `<img src=x onerror=alert(1)>` is only ever displayed as text.

## AI-assisted development

This project, including its code, tests and documentation, was developed with AI assistance and then checked by automated tests. Read the source before depending on it.

## License

Free to use, not to resell. See `LICENSE`.

## Scan a whole repository

This check is one of the six engines in GuardSuite: EnvGuard, SpecGuard, ActionGuard, DockerGuard, SQLGuard and KubeGuard, run together offline over a repository with CI gates and HTML, SARIF, CSV and JSON reports. Try the free in-browser playground at https://loaitayem.github.io/guardsuite-cli/ or get the Pro command line tool ($29, one-time) at https://loaitayem.itch.io/guardsuite-cli.

© 2026 FABROQ LLC. Terms of use: see [LICENSE](LICENSE).
