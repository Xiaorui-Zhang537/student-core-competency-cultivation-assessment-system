// Normal teacher dashboard with synthetic responses; intercept all traffic locally.
// Usage: timeout --kill-after=5s 120s node teacher-dashboard-section-retry.cjs DIST before|after [case ...].
// Optional PLAYWRIGHT_MODULE and CHROMIUM_EXECUTABLE select the installed browser/runtime.
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist = path.resolve(process.argv[2]),
  mode = process.argv[3];
assert.ok(['before', 'after'].includes(mode));
const after = mode === 'after',
  origin = 'http://127.0.0.1:39738';
const teacher = { id: '9', username: 'FixtureTeacher', role: 'TEACHER' };
const courses = ['A', 'B'].map((v, i) => ({ id: 70 + i, title: 'Fixture ' + v, teacherId: 9 }));
const gate = () => {
  let release;
  const wait = new Promise((r) => {
    release = r;
  });
  return { wait, release };
};
const chartHost = '[class~="h-[32rem]"]';
const helper = fs.readdirSync(path.join(dist, 'assets')).find((x) => /^echartsHelpers-.*\.js$/.test(x));
assert.ok(helper, 'ECharts helper chunk missing');
const cases = [
  'noCourse',
  'validEmpty',
  'analytics503',
  'performance503',
  'both503',
  'retry503',
  'aba',
  'routeReturn',
  'english503',
];
async function exercise(browser, name) {
  const en = name === 'english503',
    errors = [],
    writes = [],
    late = gate();
  const types = {};
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(24000);
    p.on('pageerror', (e) => errors.push(e.message));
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
        const file = path.resolve(dist, path.extname(uri) ? '.' + uri : 'index.html');
        if (!file.startsWith(dist + path.sep)) return route.abort();
        return route.fulfill({ path: file }).catch(() => route.abort());
      }
      if (req.method() !== 'GET') writes.push([req.method(), uri]);
      const wrap = (data) => route.fulfill({ status: 200, json: { code: 200, data } });
      if (uri === '/api/users/profile') return wrap(teacher);
      if (uri === '/api/courses') {
        const items = name === 'noCourse' ? [] : courses;
        return wrap({ items, page: 1, size: 100, total: items.length, totalPages: 1 });
      }
      const m = uri.match(/^\/api\/teachers\/analytics\/(course|class-performance)\/(70|71)$/);
      if (!m) return wrap(/unread.*count/i.test(uri) ? 0 : []);
      const [, kind, id] = m,
        k = kind + id,
        n = (types[k] = (types[k] || 0) + 1),
        perf = kind === 'class-performance';
      const slow = perf && id === '70' && n === 2 && ['aba', 'routeReturn'].includes(name);
      if (slow) await late.wait;
      const fail =
        id === '70' &&
        (perf
          ? ['performance503', 'both503', 'retry503', 'aba', 'routeReturn', 'english503'].includes(name) &&
            (n === 1 || (name === 'retry503' && n === 2))
          : ['analytics503', 'both503'].includes(name) && n === 1);
      if (fail) return route.fulfill({ status: 503, json: { message: 'Fixture unavailable' } });
      const empty = name === 'validEmpty';
      return wrap(
        perf
          ? {
              courseId: +id,
              gradeDistribution: empty
                ? []
                : [{ gradeLevel: 'A', count: slow ? 99 : id === '71' ? 31 : n > 1 ? 23 : 17 }],
            }
          : {
              courseId: +id,
              totalStudents: empty ? 0 : 18,
              completionRate: 50,
              averageScore: empty ? 0 : id === '71' ? 62.3 : n > 1 ? 73.4 : 81.2,
              totalAssignments: 5,
            },
      );
    });
    const heading = (str) => p.getByRole('heading', { name: str, exact: true });
    const emptyTitle = en ? 'Select a course' : '请选择一门课程';
    const retryName = en ? 'Retry' : '重试',
      errs = [
        en ? 'Could not load course statistics' : '课程统计加载失败',
        en ? 'Could not load the class score distribution' : '班级成绩分布加载失败',
      ];
    const alert = (i) => p.getByRole('alert').filter({ has: heading(errs[i]) });
    const retry = (i) => alert(i).getByRole('button', { name: retryName, exact: true });
    const avg = (x) => p.getByText(x, { exact: true }).first().waitFor();
    const pick = async (from, to) => {
      await p
        .locator('.ui-pill--select')
        .filter({ hasText: new RegExp('^Fixture ' + from + '$') })
        .first()
        .click();
      await p
        .locator('.ui-popover-menu')
        .getByRole('button', { name: 'Fixture ' + to, exact: true })
        .click();
    };
    // Read mounted chart options, not implementation data or the response stub.
    const distribution = async (values) => {
      const arg = { selector: chartHost, url: origin + '/assets/' + helper, values };
      await p.waitForFunction(async ({ selector, url, values }) => {
        const host = document.querySelector(selector);
        if (!host?.hasAttribute('_echarts_instance_')) return false;
        const mod = await import(url),
          get = Object.values(mod).find(
            (f) => typeof f === 'function' && f.toString().includes('getInstanceByDom'),
          );
        const series =
          get(host)
            ?.getOption()
            ?.series?.[0]?.data?.map((d) => d.value) ?? [];
        return JSON.stringify(series) === JSON.stringify(values);
      }, arg);
    };
    const respDone = p.waitForResponse((r) =>
      name === 'noCourse'
        ? new URL(r.url()).pathname === '/api/courses'
        : r.url().endsWith('/teachers/analytics/class-performance/70'),
    );
    await p.goto(origin + '/teacher/dashboard', { waitUntil: 'domcontentloaded' });
    await respDone;
    if (name === 'noCourse') {
      await heading(emptyTitle).waitFor();
    } else if (name === 'validEmpty') {
      await avg('0.0');
      await distribution([]);
    } else if (!after) {
      if (['analytics503', 'both503'].includes(name)) await heading(emptyTitle).waitFor();
      else {
        await avg('81.2');
        await distribution([]);
      }
      assert.equal(await p.getByRole('button', { name: retryName, exact: true }).count(), 0);
    } else {
      const isA = ['analytics503', 'both503'].includes(name),
        isP = name !== 'analytics503';
      if (isA) {
        await alert(0).waitFor();
        assert.equal(await p.getByText('0.0', { exact: true }).count(), 0);
      } else await avg('81.2');
      if (isP) {
        await alert(1).waitFor();
        assert.equal(await p.locator(chartHost).count(), 0);
      } else await distribution([17]);
      assert.equal(await heading(emptyTitle).count(), 0);
      if (isA) {
        await retry(0).click();
        await avg('73.4');
        if (isP) await alert(1).waitFor();
        else await distribution([17]);
      }
      if (isP) {
        const slow = ['aba', 'routeReturn'].includes(name);
        const requested = p.waitForRequest((r) => r.url().endsWith('/teachers/analytics/class-performance/70'));
        await retry(1).click();
        const retryRequest = await requested;
        if (name === 'retry503') {
          await retry(1).waitFor();
          await avg('81.2');
          await retry(1).click();
        }
        if (slow) {
          await p
            .getByRole('status')
            .filter({ hasText: /加载|Loading/ })
            .first()
            .waitFor();
          await avg('81.2');
          if (name === 'aba') {
            await pick('A', 'B');
            await avg('62.3');
            await distribution([31]);
            await pick('B', 'A');
          } else {
            await p.getByRole('button', { name: '批改作业', exact: true }).click();
            await p.waitForURL((url) => url.pathname === '/teacher/assignments');
            await p.getByRole('button', { name: '工作台', exact: true }).first().click();
            await p.waitForURL(origin + '/teacher/dashboard');
          }
          await distribution([23]);
          const old = p.waitForResponse((r) => r.request() === retryRequest && r.status() === 200);
          late.release();
          await old;
          await p.evaluate(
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
        }
        await distribution([23]);
        await avg(isA ? '73.4' : ['aba', 'routeReturn'].includes(name) ? '73.4' : '81.2');
      }
    }
    const expected = name === 'noCourse' ? {} : { course70: 1, 'class-performance70': 1 };
    if (after && name !== 'noCourse' && name !== 'validEmpty') {
      if (['analytics503', 'both503'].includes(name)) expected.course70++;
      if (name !== 'analytics503') expected['class-performance70']++;
      if (name === 'retry503') expected['class-performance70']++;
      if (['aba', 'routeReturn'].includes(name)) {
        expected.course70++;
        expected['class-performance70']++;
      }
      if (name === 'aba') {
        expected.course71 = 1;
        expected['class-performance71'] = 1;
      }
    }
    assert.deepEqual(types, expected, name);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ mode, name, types, writes, errors }));
  } finally {
    late.release();
    await ctx.close();
  }
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    headless: true,
    args: ['--no-sandbox'],
  });
  try {
    for (const name of process.argv.slice(4).length ? process.argv.slice(4) : cases) await exercise(browser, name);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
