#!/usr/bin/env node
// Serial browser smoke tests over a locally built SPA. No npm install or product writes.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const suites = [
  ['Course feedback', 'analysis-feedback-browser.cjs'],
  ['Course score trend', 'analysis-feedback-browser.cjs', '--trend'],
  ['Student course detail', 'student-course-detail-browser.cjs'],
  ['Dashboard course fallback', 'dashboard-course-fallback-browser.cjs'],
  ['Dashboard submission status', 'dashboard-submission-browser.cjs'],
  ['Student attachment upload retry', 'assignment-upload-retry.cjs'],
  ['Notification and chat lifecycle', 'notification-session-browser.cjs'],
  ['Teacher submission list', 'teacher-submissions-browser.cjs'],
  ['Teacher grading profile', 'teacher-grading-profile-browser.cjs'],
  ['Teacher ZIP on demand', 'teacher-submissions-browser.cjs', '--zip'],
];
const expectedVersions = { playwright: '1.65.2', '@sparticuz/chromium': '158.0.1' };
const usage = 'Usage: node scripts/frontend/run-browser-smoke.cjs <local-dist-dir> <browser-deps-dir>';

function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    return 0;
  }
  if (args.length !== 2 || args.some(arg => arg.startsWith('-'))) throw new Error(usage);
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('This browser fixture has been verified only on Linux x86-64.');
  }
  const dist = path.resolve(args[0]);
  if (!fs.statSync(path.join(dist, 'index.html'), { throwIfNoEntry: false })?.isFile()
    || !fs.statSync(path.join(dist, 'assets'), { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Expected a local production build directory containing index.html and assets/.');
  }
  const modules = path.join(path.resolve(args[1]), 'node_modules');
  for (const [name, version] of Object.entries(expectedVersions)) {
    const manifest = path.join(modules, name, 'package.json');
    if (!fs.existsSync(manifest) || JSON.parse(fs.readFileSync(manifest, 'utf8')).version !== version) {
      throw new Error(`Install ${name}@${version} in the isolated browser-deps-dir; see scripts/frontend/README.md.`);
    }
  }

  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stucore-smoke-'));
  const results = [];
  try {
    const cacheDir = path.join(runDir, 'cache');
    fs.mkdirSync(cacheDir);
    fs.symlinkSync(modules, path.join(runDir, 'node_modules'), 'dir');
    for (const file of new Set(suites.map(([, source]) => source))) {
      fs.copyFileSync(path.join(__dirname, file), path.join(runDir, file));
    }
    // One browser startup at a time: the first suite unpacks the local Chromium binary.
    for (const [label, file, ...flags] of suites) {
      console.log(`\n>>> ${label}`);
      const result = spawnSync(process.execPath, [path.join(runDir, file), dist, ...flags], {
        cwd: runDir,
        env: { ...process.env, TMPDIR: runDir, XDG_CACHE_HOME: cacheDir },
        stdio: 'inherit',
        timeout: 120_000,
      });
      const failure = result.error?.code ?? result.signal ?? (result.status === 0 ? null : result.status ?? 'unknown');
      results.push({ label, failure });
    }
  } finally {
    fs.rmSync(runDir, { recursive: true, force: true });
  }

  console.log('\nBrowser smoke summary:');
  for (const { label, failure } of results) {
    console.log(failure === null ? `PASS ${label}` : `FAIL ${label} (${failure})`);
  }
  return results.some(({ failure }) => failure !== null) ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
