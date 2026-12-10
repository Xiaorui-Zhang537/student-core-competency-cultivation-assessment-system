// Actual Pinia store, isolated synthetic responses; no HTTP or production.
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const frontend = path.resolve(__dirname, '../../frontend');
const dep = name => require(path.join(frontend, 'node_modules', name));
const { buildSync } = dep('esbuild');
const { createPinia, setActivePinia } = dep('pinia');
const code = buildSync({
  entryPoints: [path.join(frontend, 'src/stores/student.ts')],
  bundle: true, write: false, format: 'cjs', platform: 'node',
  external: ['pinia', 'vue', '@/*', './ui'],
}).outputFiles[0].text;

function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

function fixture() {
  const overview = [], fallbacks = [];
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module,
    require(name) {
      if (name === './ui') return { useUIStore: () => ({ loading: false }) };
      if (name === '@/utils/api-handler') return { handleApiCall: async call => {
        try { return await call(); } catch { return null; }
      } };
      if (name === '@/api/student.api') return { studentApi: {
        getDashboardData() {
          const next = deferred(); overview.push(next); return next.promise;
        },
        getMyCourses(params) {
          assert.equal(params.page, 1);
          assert.equal(params.size, 5);
          const next = deferred(); fallbacks.push(next); return next.promise;
        },
      } };
      return dep(name);
    },
  });
  setActivePinia(createPinia());
  const store = module.exports.useStudentStore();
  return { overview, fallbacks, store, course: () => store.dashboardData.activeCourses[0]?.title };
}
const turn = () => new Promise(resolve => setImmediate(resolve));
const course = title => ({ id: 7, title, teacherName: 'Fixture', progress: 38 });
const payload = (courses, progress = 10) => ({
  recentCourses: courses, pendingAssignments: [], stats: { activeCourses: 0, overallProgress: progress },
});

async function main() {
  const f = fixture();
  const first = f.store.fetchDashboardData();
  f.overview[0].resolve(payload([]));
  await turn();
  assert.equal(f.fallbacks.length, 1);
  const newest = f.store.fetchDashboardData();
  f.overview[1].resolve(payload([course('newest')], 88));
  await newest;
  f.fallbacks[0].resolve({ items: [course('old fallback')] });
  await first;
  assert.equal(f.course(), 'newest', 'late fallback must not overwrite the fresh dashboard');
  assert.equal(f.store.dashboardData.overallProgress, 88);

  const oldOverview = f.store.fetchDashboardData();
  const fresh = f.store.fetchDashboardData();
  f.overview[3].resolve(payload([course('fresh')], 92));
  await fresh;
  f.overview[2].resolve(payload([]));
  await turn();
  assert.equal(f.fallbacks.length, 1, 'superseded overview must not launch a fallback');
  await oldOverview;
  assert.equal(f.course(), 'fresh');

  const properFallback = f.store.fetchDashboardData();
  f.overview[4].resolve(payload([]));
  await turn();
  f.fallbacks[1].resolve({ items: [course('compatible course')] });
  await properFallback;
  assert.equal(f.course(), 'compatible course', 'zero active counter does not disable compatibility fallback');

  const failedFallback = f.store.fetchDashboardData();
  f.overview[5].resolve(payload([], 77));
  await turn();
  f.fallbacks[2].reject(new Error('normal temporary failure'));
  await failedFallback;
  assert.equal(f.course(), undefined);
  assert.equal(f.store.dashboardData.overallProgress, 77, 'current summary still renders on fallback failure');

  const empty = f.store.fetchDashboardData();
  f.overview[6].resolve(payload([]));
  await turn();
  f.fallbacks[3].resolve({ items: [] });
  await empty;
  assert.equal(f.course(), undefined);
  console.log('PASS actual dashboard store: stale overview/fallback ignored, normal empty/compatibility/failure unchanged');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
