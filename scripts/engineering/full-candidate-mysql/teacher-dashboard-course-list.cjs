// Local teacher dashboard course-list comparison. No external requests, accounts or data.
// Usage: timeout --kill-after=5s 180s node teacher-dashboard-course-list.cjs DIST before|after [case ...].
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist = path.resolve(process.argv[2]),
  mode = process.argv[3],
  after = mode === 'after';
assert.ok(['after', 'before'].includes(mode));
const origin = 'http://127.0.0.1:39820';
const old = { id: 70, title: 'Fixture Old', teacherId: 9 },
  next = { id: 71, title: 'Fixture Current', teacherId: '9' },
  other = { id: 72, title: 'Fixture Other', teacherId: 12 };
// The list responses are consumed in order across dashboard, assignments and return visits.
const mixed = [other, next, old];
const plans = {
  cold503: [503, mixed],
  repeated503: [503, 503, mixed],
  offline: ['offline', mixed],
  empty: [[]],
  onlyOther: [[other]],
  ownerOrder: [mixed],
  warm503: [[old], [old], 503, [next]],
  lateSuccess: [[old], [next], [next]],
  lateFailure: [503, [next], [next]],
  english503: [503, mixed],
};
const cases = Object.keys(plans);
function gate() {
  let release;
  const wait = new Promise((r) => (release = r));
  return { wait, release };
}
async function test(browser, name) {
  assert.ok(cases.includes(name));
  const en = name === 'english503',
    delayed = name.startsWith('late'),
    warm = name === 'warm503';
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } }),
    p = await ctx.newPage();
  const held = gate(),
    attempts = [],
    summary = [],
    pageErrors = [],
    writes = [];
  const emptyTitle = en ? 'Select a course' : '请选择一门课程',
    retryText = en ? 'Retry' : '重试',
    errorTitle = en ? 'Could not load the course list' : '课程列表加载失败';
  const byHeading = (s) => p.getByRole('heading', { name: s, exact: true });
  const retry = p
    .getByRole('alert')
    .filter({ has: byHeading(errorTitle) })
    .getByRole('button', { name: retryText, exact: true });
  const selector = p.locator('button.ui-pill--select').first(),
    avg = (id) => p.getByText(id === 70 ? '80.7' : '91.2', { exact: true }).waitFor();
  const checkCourse = async (course) => {
    await avg(course.id);
    assert.equal((await selector.textContent()).trim(), course.title);
  };
  p.setDefaultTimeout(18000);
  p.on('pageerror', (e) => pageErrors.push(e.message));
  await p.addInitScript((en) => {
    localStorage.setItem('token', 'fixture-token');
    localStorage.setItem('locale', en ? 'en-US' : 'zh-CN');
  }, en);
  await p.route('**/*', async (route) => {
    const req = route.request(),
      u = new URL(req.url()),
      uri = u.pathname;
    if (u.origin !== origin) return route.abort();
    if (!uri.startsWith('/api/')) {
      const f = path.resolve(dist, path.extname(uri) ? '.' + uri : 'index.html');
      assert.ok(f.startsWith(dist + path.sep));
      return route.fulfill({ path: f }).catch(() => {});
    }
    if (req.method() !== 'GET') writes.push(req.method() + ' ' + uri);
    const wrap = (data) => route.fulfill({ status: 200, json: { code: 200, data } });
    if (uri === '/api/users/profile') return wrap({ id: '9', username: 'FixtureTeacher', role: 'TEACHER' });
    if (uri === '/api/courses') {
      const nth = attempts.push(Object.fromEntries(u.searchParams));
      if (nth === 1) await held.wait;
      const items = plans[name][nth - 1];
      if (items === 'offline') return route.abort('failed');
      if (items === 503) return route.fulfill({ status: 503, json: { message: 'Fixture unavailable' } });
      assert.ok(Array.isArray(items), 'unexpected list request: ' + nth);
      return wrap({ items, page: 1, size: 100, total: items.length, totalPages: 1 });
    }
    const m = uri.match(/^\/api\/teachers\/analytics\/(course|class-performance)\/(\d+)$/);
    if (m) {
      const [, kind, id] = m;
      summary.push(kind + ':' + id);
      return wrap(
        kind === 'course'
          ? {
              courseId: id,
              totalStudents: 17,
              totalAssignments: 5,
              completionRate: 90,
              averageScore: id === '70' ? 80.7 : 91.2,
            }
          : { courseId: id, gradeDistribution: [{ gradeLevel: 'A', count: 8 }] },
      );
    }
    return wrap(/unread.*count/i.test(uri) ? 0 : []);
  });
  const leave = async () => {
    const req = p.waitForResponse((r) => new URL(r.url()).pathname === '/api/courses');
    await p.getByRole('button', { name: '批改作业', exact: true }).click();
    await p.waitForURL((u) => u.pathname === '/teacher/assignments');
    await req;
  };
  const back = async () => {
    const req = p.waitForResponse((r) => new URL(r.url()).pathname === '/api/courses');
    await p.getByRole('button', { name: '工作台', exact: true }).first().click();
    await p.waitForURL(origin + '/teacher/dashboard');
    await req;
  };
  const painted = () =>
    p.evaluate(
      () =>
        new Promise((r) => {
          const t = setTimeout(r, 550);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              clearTimeout(t);
              r();
            }),
          );
        }),
    );
  const expectedStats = [],
    expect = (id) => expectedStats.push('course:' + id, 'class-performance:' + id);
  let expectedLists = 1;
  try {
    const first = p.waitForRequest((r) => new URL(r.url()).pathname === '/api/courses');
    await p.goto(origin + '/teacher/dashboard', { waitUntil: 'domcontentloaded' });
    const pending = await first;
    if (after) {
      await p
        .getByRole('status')
        .filter({ hasText: /加载|Loading/ })
        .first()
        .waitFor();
      assert.equal(await byHeading(emptyTitle).count(), 0);
      assert.ok(await selector.isDisabled());
    } else {
      await byHeading(emptyTitle).waitFor();
    }
    assert.deepEqual(summary, []);
    if (delayed) {
      await leave();
      await back();
      await checkCourse(next);
      expect(next.id);
      expectedLists = 3;
      const done = p.waitForResponse((r) => r.request() === pending);
      held.release();
      await (await done).finished();
      await painted();
      if (!after && name === 'lateSuccess') {
        await avg(next.id);
        await selector.click();
        await p.locator('.ui-popover-menu').getByRole('button', { name: old.title, exact: true }).waitFor();
        assert.equal(
          await p.locator('.ui-popover-menu').getByRole('button', { name: next.title, exact: true }).count(),
          0,
        );
      } else await checkCourse(next);
    } else {
      const initialDone =
        name === 'offline'
          ? p.waitForEvent('requestfailed', (r) => r === pending)
          : p.waitForResponse((r) => r.request() === pending);
      held.release();
      await initialDone;
      if (warm) {
        await checkCourse(old);
        expect(old.id);
        await leave();
        await back();
        expectedLists = 3;
      }
      if (name === 'ownerOrder') {
        await checkCourse(next);
        expect(next.id);
        await selector.click();
        const menu = p.locator('.ui-popover-menu');
        assert.equal(await menu.getByRole('button', { name: other.title }).count(), 0);
        await menu.getByRole('button', { name: old.title, exact: true }).click();
        await checkCourse(old);
        expect(old.id);
      } else if (['empty', 'onlyOther'].includes(name)) {
        await byHeading(emptyTitle).waitFor();
        assert.equal(await retry.count(), 0);
      } else if (after) {
        await retry.waitFor();
        assert.ok(await selector.isDisabled());
        assert.equal(await byHeading(emptyTitle).count(), 0);
        assert.deepEqual([...summary].sort(), [...expectedStats].sort());
        await retry.click();
        expectedLists++;
        if (name === 'repeated503') {
          await retry.waitFor();
          assert.deepEqual(summary, []);
          await retry.click();
          expectedLists++;
        }
        await checkCourse(next);
        expect(next.id);
        assert.equal(await retry.count(), 0);
      } else {
        if (warm) {
          await checkCourse(old);
          expect(old.id);
        } else await byHeading(emptyTitle).waitFor();
        assert.equal(await retry.count(), 0);
      }
    }
    assert.equal(attempts.length, expectedLists);
    for (const q of attempts) assert.deepEqual(q, { page: '1', size: '100' });
    assert.deepEqual([...summary].sort(), expectedStats.sort());
    assert.deepEqual(writes, []);
    assert.deepEqual(pageErrors, []);
    console.log(
      JSON.stringify({ mode, name, listReads: attempts.length, overviewReads: summary, writes, pageErrors }),
    );
  } finally {
    held.release();
    await ctx.close();
  }
}
(async () => {
  const b = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    headless: true,
  });
  try {
    for (const n of process.argv.slice(4).length ? process.argv.slice(4) : cases) await test(b, n);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
