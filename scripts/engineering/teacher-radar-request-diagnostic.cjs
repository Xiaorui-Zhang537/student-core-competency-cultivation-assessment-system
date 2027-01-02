// Synthetic classroom; all browser requests are answered locally, including API reads.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const dist = path.resolve(process.argv[2]);
const origin = 'http://127.0.0.1:39731';
const old = process.argv.includes('--before');
const teacher = { id: '9', username: 'FixtureTeacher', role: 'TEACHER' };
const courses = [{ id: 7, title: 'Course A', teacherId: 9 }, { id: 8, title: 'Course B', teacherId: 9 }];
const rows = ['Alice', 'Bob', 'Carol'].map((studentName, i) => ({
  studentId: 2001 + i, studentName, dimensionScores: {}, radarArea: 0, radarClassification: 'D'
}));
const dimensions = ['道德认知', '学习态度', '学习能力', '学习方法', '学习成绩'];
const series = { studentScores: [70, 80, 90, 60, 74], classAvgScores: [60, 82, 80, 75, 72] };
const data = (r, data) => r.fulfill({ status: 200, json: { code: 200, data } });
const calls = [], errors = [];
let holdRank, holdRadar, failOne = false;
function pause() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}
async function intercept(route) {
  const request = route.request(), { origin: host, pathname, searchParams } = new URL(request.url());
  if (host !== origin) return route.abort();
  if (!pathname.startsWith('/api/')) {
    const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html');
    if (!file.startsWith(dist + path.sep)) return route.abort();
    return route.fulfill({ path: file }).catch(() => route.abort());
  }
  if (pathname === '/api/users/profile') return data(route, teacher);
  if (pathname === '/api/courses') return data(route, { items: courses, page: 1, size: 100, total: 2, totalPages: 1 });
  if (pathname.endsWith('/students')) {
    if (holdRank) await holdRank.wait;
    return data(route, { items: rows, studentOptions: rows, total: rows.length });
  }
  if (pathname.startsWith('/api/teachers/analytics/')) return data(route, { gradeDistribution: [] });
  if (pathname === '/api/assignments') return data(route, { items: [{ id: 501, title: 'Task A' }] });
  if (pathname.startsWith('/api/teachers/ability/')) {
    const kind = pathname.split('/').at(-1);
    const body = request.method() === 'POST' ? request.postDataJSON() : Object.fromEntries(searchParams);
    calls.push([kind, String(body.courseId), String(body.studentId ?? ''), body.includeClassAvg ?? '']);
    if (kind === 'dimension-insights') return data(route, { items: [{ name: 'Fixture ' + body.studentId, scoreA: 82 }] });
    if (holdRadar) { const gate = holdRadar; holdRadar = undefined; await gate.wait; return data(route, { dimensions: [] }); }
    if (failOne) { failOne = false; return route.fulfill({ status: 200, json: { code: 503, data: null, message: 'Fixture failed' } }); }
    return data(route, kind === 'compare' ? { dimensions, seriesA: series, seriesB: series } : { dimensions, ...series });
  }
  return data(route, /unread.*count/i.test(pathname) ? 0 : []);
}

async function main() {
  const { default: binary } = await import(require.resolve('@sparticuz/chromium'));
  const browser = await chromium.launch({ args: binary.args, executablePath: await binary.executablePath(), headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 1050 } });
    page.setDefaultTimeout(24000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', intercept);
    await page.addInitScript(() => { localStorage.setItem('locale', 'zh-CN'); localStorage.setItem('token', 'fixture-token'); });
    const goto = () => page.goto(origin + '/teacher/analytics?courseId=7&studentId=2001', { waitUntil: 'domcontentloaded' });
    const option = async (pattern, name) => {
      await page.locator('.ui-pill--select').filter({ hasText: pattern }).first().click();
      await page.locator('.ui-popover-menu').getByRole('button', { name, exact: true }).click();
    };
    const chart = page.locator('.radar-chart canvas').first();
    const toggle = page.getByText('开启对比', { exact: true }).locator('..').locator('button[aria-pressed]');
    const refresh = page.getByRole('button', { name: '刷新', exact: true }).first();
    const chosen = page.getByRole('button', { name: '已选为分析对象', exact: true });
    async function check(label, kind, course, student, count = 1, insights = 1, avg = '', insightAvg = avg || 'both') {
      if (insights) await page.getByText('Fixture ' + student, { exact: true }).waitFor();
      await chart.waitFor();
      // A second radar previously arrived at the 120 ms watcher boundary.
      await page.waitForTimeout(340);
      const seen = calls.splice(0);
      console.log(label, JSON.stringify(seen));
      assert.deepEqual(seen.filter(r => r[0] !== 'dimension-insights'), Array(count).fill([kind,course,student,avg]));
      assert.deepEqual(seen.filter(r => r[0] === 'dimension-insights'), Array(insights).fill(['dimension-insights',course,student,insightAvg]));
      assert.deepEqual(errors, []);
    }
    await goto();
    await chosen.waitFor();
    await check('link', 'radar', '7', '2001', old ? 2 : 1);
    for (const [from, to] of [['Alice', 'Bob'], ['Bob', 'Bob']]) {
      await option(new RegExp('^' + from + '$'), to);
      await check(from === to ? 'reselect' : 'student', 'radar', '7', '2002',
        old && from !== to ? 2 : 1, from === to ? 0 : 1);
    }
    await refresh.click();
    await check('refresh', 'radar', '7', '2002');
    await toggle.click();
    await check('compare', 'compare', '7', '2002', 1, 1, 'both');
    await option(/^Bob$/, 'Carol');
    await check('compare-student', 'compare', '7', '2003', old ? 2 : 1, 1, 'both');
    await option(/班级均值: A与B/, '班级均值: 仅A');
    await check('mean', 'compare', '7', '2003', 1, 0, 'A');
    await toggle.click();
    await check('single', 'radar', '7', '2003', 1, 1, '', 'A');
    holdRank = pause();
    await goto();
    await page.getByText('Fixture 2001', { exact: true }).waitFor();
    await chart.waitFor();
    holdRank.release(); holdRank = undefined;
    await chosen.waitFor();
    await check('late-rank', 'radar', '7', '2001', old ? 2 : 1);
    await option(/^Course A$/, 'Course B');
    await page.locator('.ui-pill--select').filter({ hasText: /^请选择学生$/ }).waitFor();
    await check('change-course', 'radar', '8', '', old ? 2 : 1, 0);
    await page.getByRole('button', { name: '选为分析对象', exact: true }).first().click();
    await check('ranking', 'radar', '8', '2001');
    failOne = true;
    await option(/^Alice$/, 'Bob');
    await check('failure-retry', 'radar', '8', '2002', 2);
    const delayed = holdRadar = pause();
    const stale = page.waitForRequest(r => r.url().includes('radar?courseId=8&studentId=2003'));
    await option(/^Bob$/, 'Carol');
    await stale;
    await page.getByText('Fixture 2003', { exact: true }).waitFor();
    const oldCalls = calls.splice(0);
    assert.equal(oldCalls.filter(r => r[0] === 'radar').length, old ? 2 : 1);
    await option(/^Carol$/, 'Alice');
    await check('return', 'radar', '8', '2001', old ? 2 : 1);
    delayed.release();
    await page.waitForTimeout(250);
    assert.ok(await chart.isVisible(), 'stale response must not hide the current chart');
    assert.equal(calls.length, 0);
    assert.deepEqual(errors, []);
    console.log('PASS teacher analytics automatic loads, reselect, manual refresh, retry and stale response');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

