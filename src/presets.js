'use strict';

/** One-click samples for the browser demo. Plain strings (no template literals) so `${{ }}` stays literal. */

const WORKFLOW_PRESETS = Object.freeze([
  {
    id: 'clean',
    label: 'Clean Production CI',
    fileName: 'ci.yml',
    source: [
      'name: CI',
      'on:',
      '  push:',
      '    branches: [main]',
      '  pull_request:',
      'concurrency:',
      '  group: ci-${{ github.ref }}',
      '  cancel-in-progress: true',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-latest',
      '    timeout-minutes: 15',
      '    steps:',
      '      - uses: actions/checkout@v4',
      '      - uses: actions/setup-node@v4',
      '        with:',
      '          node-version: 20',
      '          cache: npm',
      '      - run: npm ci',
      '      - run: npm test',
      '',
    ].join('\n'),
  },
  {
    id: 'vulnerable',
    label: 'Vulnerable PR Workflow',
    fileName: 'pr-check.yml',
    source: [
      'name: PR Check',
      'on:',
      '  pull_request:',
      '    types: [opened, edited]',
      'permissions: write-all',
      'jobs:',
      '  greet:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: someorg/deploy-action@main',
      '      - run: echo "PR title: ${{ github.event.pull_request.title }}"',
      '',
    ].join('\n'),
  },
  {
    id: 'broken',
    label: 'Multi-Doc / Broken Cron',
    fileName: 'nightly.yml',
    source: [
      'name: Nightly',
      'on:',
      '  schedule:',
      '    - cron: "*/1 * * * *"',
      '    - cron: "61 25 * * *"',
      'jobs:',
      '  job:',
      '    runs-on: ubuntu-18.04',
      '    steps:',
      '      - run: echo nightly',
      '---',
      'name: Second document',
      '',
    ].join('\n'),
  },
]);

const CRON_PRESETS = Object.freeze(['0 0 */2 * *', '0 9 * * MON-FRI', '0 0 29 2 *', '*/1 * * * *']);

module.exports = { WORKFLOW_PRESETS, CRON_PRESETS };
