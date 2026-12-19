// Deterministic test of the actual request coordinator and Pinia store contract.
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const frontend = path.resolve(__dirname, '../../frontend');
const dependency = name => require(path.join(frontend, 'node_modules', name));
const { buildSync } = dependency('esbuild');
const { createPinia, setActivePinia } = dependency('pinia');

function load(entryPoint, mocks = {}) {
  const module = { exports: {} };
  const code = buildSync({
    entryPoints: [path.join(frontend, entryPoint)], bundle: true, write: false, format: 'cjs', platform: 'node',
    external: ['vue', 'pinia', '@/*', './ui'],
  }).outputFiles[0].text;
  vm.runInNewContext(code, { module, require: name => mocks[name] ?? dependency(name) });
  return module.exports;
}
const { createDashboardSubmissionChecks } = load('src/features/student/utils/dashboardSubmissionChecks.ts');

async function main() {
  const calls = [];
  let allow;
  const once = createDashboardSubmissionChecks(id => {
    calls.push(id);
    return new Promise(resolve => { allow = resolve; });
  });
  const rows = [{ id: 501 }, { id: '501' }, { id: null }];
  const a = once(rows);
  const b = once(rows);
  await Promise.resolve();
  assert.deepEqual(calls, ['501']);
  allow(true);
  await Promise.all([a, b]);
  await once(rows);
  assert.deepEqual(calls, ['501']);

  const got = { status: 'graded' };
  const api = { getSubmissionForAssignment: async id => {
    if (id === 'fail') throw new Error('temporary network failure');
    return id === 'missing' ? null : got;
  } };
  const { useSubmissionStore } = load('src/stores/submission.ts', {
    '@/api/submission.api': { submissionApi: api },
    './ui': { useUIStore: () => ({ loading: false }) },
    '@/utils/api-handler': { handleApiCall: async call => {
      try { return await call(); } catch { return null; }
    } },
  });
  setActivePinia(createPinia());
  const submission = useSubmissionStore();
  assert.equal(await submission.fetchSubmissionForAssignment('missing'), true);
  assert.equal(submission.submissions.has('missing'), false);
  assert.equal(await submission.fetchSubmissionForAssignment('fail'), false);
  assert.equal(await submission.fetchSubmissionForAssignment('complete'), true);
  assert.deepEqual(submission.submissions.get('complete'), got);

  const seen = [];
  let attempts = 0;
  const retry = createDashboardSubmissionChecks(async id => {
    seen.push(id);
    if (id === 'fail' && attempts++ === 0) return submission.fetchSubmissionForAssignment('fail');
    return submission.fetchSubmissionForAssignment('missing');
  });
  const checks = [{ id: 'missing' }, { id: 'fail' }];
  await retry(checks);
  await retry(checks);
  await retry(checks);
  assert.deepEqual(seen, ['missing', 'fail', 'fail']);
  console.log('PASS dashboard status checks: concurrent snapshots coalesce; successful empty response memoized; failure retryable');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
