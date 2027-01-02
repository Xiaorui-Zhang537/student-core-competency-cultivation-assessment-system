// Benchmarks request ordering and checks visible progress on exact bundles. All routes use local fixtures.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const dist = path.resolve(process.argv[2]);
const before = process.argv.includes('--before');
const collect = promise => promise.then(value => ({ value }), error => ({ error }));
async function valueOf(result) {
  const { value, error } = await result;
  if (error) throw error;
  return value;
}
const origin = 'http://127.0.0.1:39833';
const actor = { id: '12', username: 'FixtureStudent', role: 'STUDENT' };
const title = id => 'Fixture Course ' + id;
const fixtureIds = [101, 102, 103, 104, 105, 106, 107];
const rows = fixtureIds.map(id => ({ id, title: title(id), teacherName: 'Fixture Teacher', progress: 0 }));
const lessons = id => [0, 1].map(index => ({
  id: id * 10 + index, title: 'Lesson ' + id + '-' + index, chapterId: 5, orderIndex: index + 1,
  progress: id === 104 && index === 0 ? 100 : 0,
}));
const lessonProgress = id => [{ lesson_id: id * 10, percentage: ' 100 ' }, { lessonID: id * 10 + 1, progress: ' 20.4 ' }];
function gate() {
  let release;
  return { wait: new Promise(resolve => { release = resolve; }), release };
}
const ok = (route, data) => route.fulfill({ status: 200, json: { code: 200, data } });
const fail = route => route.fulfill({ status: 503, body: '' });
const matchesRequest = (kind, id) => req => new URL(req.url()).pathname === (
  kind === 'aggregate' ? '/api/students/courses/' + id + '/progress' :
    '/api/lessons/course/' + id + '/' + (kind === 'lessons' ? 'student-progress' : 'progress-percentage')
);
function makeMock() {
  const blockList = gate(), blockPercentage = gate(), calls = [];
  const requestSeen = (kind, id) => calls.filter(call => call[0] === kind && call[1] === id).length;
  async function mock(route) {
    const req = route.request(), { origin: host, pathname } = new URL(req.url());
    if (host !== origin) return route.abort();
    if (!pathname.startsWith('/api/')) {
      const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html');
      if (!file.startsWith(dist + path.sep)) return route.abort();
      return route.fulfill({ path: file }).catch(() => route.abort());
    }
    if (pathname === '/api/users/profile') return ok(route, actor);
    if (pathname === '/api/students/my-courses/paged' || pathname === '/api/courses') return ok(route, { items: rows, page: 1, size: 12, total: rows.length, totalPages: 1 });
    if (pathname === '/api/students/dashboard') return ok(route, { recentCourses: [{ id: 107, title: title(107) }] });
    if (pathname === '/api/auth/logout') return ok(route, {});
    let match = pathname.match(/^\/api\/courses\/(10[1-7])$/);
    if (match) return ok(route, rows.find(row => row.id === Number(match[1])));
    match = pathname.match(/^\/api\/lessons\/course\/(10[1-7])$/);
    if (match) return ok(route, lessons(Number(match[1])));
    match = pathname.match(/^\/api\/lessons\/course\/(10[1-7])\/(student-progress|progress-percentage)$/);
    if (match) {
      const id = Number(match[1]);
      const kind = match[2] === 'student-progress' ? 'lessons' : 'alternate';
      calls.push([kind, id]);
      if (kind === 'alternate') return ok(route, ' 27.6 ');
      if ([101, 102, 103, 105, 106].includes(id)) await blockList.wait;
      if (id === 104) return fail(route);
      return ok(route, lessonProgress(id));
    }
    match = pathname.match(/^\/api\/students\/courses\/(10[1-7])\/progress$/);
    if (match) {
      const id = Number(match[1]);
      calls.push(['aggregate', id]);
      if ([105, 106].includes(id)) await blockPercentage.wait;
      if (id === 103) return fail(route);
      return ok(route, { progress: ({ 101: ' 63.6 ', 102: ' 0 ', 104: 37, 105: 0, 106: 0, 107: 45 })[id] });
    }
    if (pathname === '/api/students/assignments') return ok(route, { items: [{ status: 'pending' }], total: 1 });
    if (pathname.endsWith('/participants')) return ok(route, { teachers: [], classmates: [] });
    return ok(route, /unread.*count/i.test(pathname) ? 0 : []);
  }
  function release() { blockList.release(); blockPercentage.release(); }
  return { blockList, blockPercentage, calls, requestSeen, mock, release };
}

async function main() {
  const binaryPath = process.env.CHROMIUM_EXECUTABLE;
  const binary = !binaryPath && (await import(require.resolve('@sparticuz/chromium'))).default;
  const browser = await chromium.launch(binaryPath ? { executablePath: binaryPath, headless: true } :
    { executablePath: await binary.executablePath(), args: binary.args, headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 1050 } });
    page.setDefaultTimeout(24000);
    await page.addInitScript(expectedOrigin => {
      if (location.origin !== expectedOrigin) return;
      localStorage.setItem('locale', 'zh-CN');
      localStorage.setItem('token', 'fixture-token');
    }, origin);
    for (const id of fixtureIds.filter(id => id !== 107)) {
      const fixture = makeMock();
      const errors = [], requests = [];
      const { blockList, calls, mock, requestSeen } = fixture;
      const onError = error => errors.push(error.message);
      const onRequest = request => {
        const route = new URL(request.url());
        if (route.origin === origin && route.pathname.startsWith('/api/')) requests.push(route.pathname);
      };
      page.on('pageerror', onError);
      page.on('request', onRequest);
      await page.route('**/*', mock);
      const heading = course => page.getByRole('heading', { name: title(course), exact: true });
      const firstList = collect(page.waitForRequest(matchesRequest('lessons', id), {timeout: 45000}));
      const aggRequest = id >= 105 && !before ? collect(page.waitForRequest(matchesRequest('aggregate', id), {timeout: 45000})) : null;
      const aggResponse = collect(page.waitForResponse(res => matchesRequest('aggregate', id)(res.request()), {timeout: 90000}));
      const bar = page.locator('main .h-full.transition-all.duration-300.ease-out.rounded-full').first();
      const assertBar = percentage => page.waitForFunction(p => {
        const el = document.querySelector('main .h-full.transition-all.duration-300.ease-out.rounded-full');
        return el?.style.width === p + '%';
      }, percentage, { polling: 100 });
      const countText = value => page.getByText(value + ' / 2 已完成', { exact: true });
      const assertCalls = (kind, count, course = id) => assert.equal(requestSeen(kind, course), count, kind + ' for ' + course);
      try {
        await page.goto(origin + '/student/courses/' + id, { waitUntil: 'domcontentloaded' });
        await Promise.all([heading(id).waitFor(), valueOf(firstList)]);
        if ([101, 102, 103].includes(id)) {
          if (before) {
            // Wait for a rendered frame with the lesson response still blocked; the old flow cannot run its second query.
            await assertBar(0);
            await page.waitForTimeout(200);
            assertCalls('aggregate', 0);
            assertCalls('alternate', 0);
          } else {
            const res = await valueOf(aggResponse);
            assert.equal(res.status(), id === 103 ? 503 : 200);
            await assertBar(({ 101: 64, 102: 28, 103: 0 })[id]);
            assertCalls('aggregate', 1);
            assertCalls('alternate', id === 102 ? 1 : 0);
          }
          await countText(0).waitFor();
          console.log('held lesson read', id, JSON.stringify({ width: await bar.evaluate(el => el.style.width), aggregate: requestSeen('aggregate', id), alternate: requestSeen('alternate', id) }));
          blockList.release();
        }
        if (id <= 104) {
          await valueOf(aggResponse);
          await countText(1).waitFor();
          const expected = ({ 101: 64, 102: 28, 103: 50, 104: 37 })[id];
          await assertBar(expected);
          assertCalls('lessons', 1);
          assertCalls('aggregate', 1);
          assertCalls('alternate', id === 102 ? 1 : 0);
          console.log('both ready', id, JSON.stringify({ width: await bar.evaluate(el => el.style.width), calls }));
        } else {
          if (aggRequest) await valueOf(aggRequest);
          if (id === 105) {
            await page.getByRole('button', { name: '我的课程', exact: true }).click();
            await page.waitForURL(origin + '/student/courses');
            await heading(107).click();
            await page.waitForURL(origin + '/student/courses/107');
            await assertBar(45);
            await countText(1).waitFor();
          } else {
            await page.getByRole('button', { name: '我', exact: true }).click();
            await page.getByRole('button', { name: '退出登录', exact: true }).click();
            await page.waitForURL(url => url.pathname === '/auth/login');
            assert.equal(await page.evaluate(() => localStorage.getItem('token')), null);
          }
          const oldFallback = before ? page.waitForResponse(res => matchesRequest('alternate', id)(res.request())) : null;
          fixture.release();
          await valueOf(aggResponse);
          if (oldFallback) await oldFallback;
          await page.waitForTimeout(300);
          assertCalls('alternate', before ? 1 : 0);
          if (id === 105) {
            await heading(107).waitFor();
            await assertBar(45);
            await countText(1).waitFor();
            assertCalls('lessons', 1, 107);
            assertCalls('aggregate', 1, 107);
          }
          console.log('old result after ' + (id === 105 ? 'switch' : 'sign-out'), JSON.stringify(calls));
        }
        assert.deepEqual(errors, []);
      } catch (error) {
        console.log('scenario failed', id, requests, calls, errors, page.url());
        console.log('aggregate bar', await bar.evaluate(el => el.style.width).catch(() => 'absent'));
        console.log(await page.locator('main').innerText({ timeout: 2000 }).catch(() => '<closed>'));
        throw error;
      } finally {
        fixture.release();
        page.off('pageerror', onError);
        page.off('request', onRequest);
        await page.goto('about:blank');
        await page.unroute('**/*', mock);
      }
    }
    console.log('PASS student course progress parallel reads, fallback, and stale reads');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
