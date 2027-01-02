// Usage: node student-course-scope-diagnostic.cjs <dist> [--before | --retry-detail].
// Playwright 1.65.2 + @sparticuz/chromium 158.0.1 or CHROMIUM_EXECUTABLE.
// All traffic intercepted. Remounts use actual UI, same-record jumps use Vue Router.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const dist = path.resolve(process.argv[2]);
const before = process.argv.includes('--before');
const retryDetail = process.argv.includes('--retry-detail');
assert(!(before && retryDetail), 'choose one historical mode or --retry-detail');
const origin = 'http://127.0.0.1:39834';
const coursePath = id => '/student/courses/' + id;
const rows = [101, 102, 103, 104, 105].map(id => ({ id, title: 'Course ' + id, progress: 0 }));
const ok = (route, data) => route.fulfill({ status: 200, json: { code: 200, data } });
const label = (id, n = 1) => id + '-' + n;
const percent = (id, n) => (id - 100) * 10 + n;

function fixture() {
  const calls = new Map(), held = new Map(), failed = new Set(), releases = [];
  const count = (kind, id) => calls.get(kind + id) || 0;
  function hold(kind, id) {
    let release, started, finished;
    const wait = new Promise(resolve => { release = resolve; });
    const startedPromise = new Promise(resolve => { started = resolve; });
    const finishedPromise = new Promise(resolve => { finished = resolve; });
    releases.push(release);
    held.set(kind + id, { started, wait, finished });
    return { started: startedPromise, release: () => { release(); return finishedPromise; } };
  }
  async function respond(route, kind, id, payload) {
    const key = kind + id, n = count(kind, id) + 1;
    calls.set(key, n);
    const block = held.get(key);
    if (block) {
      held.delete(key);
      block.started();
      await block.wait;
    }
    try {
      if (failed.has(key)) return await route.fulfill({ status: 503, json: { message: 'failed-' + key } });
      return await ok(route, payload(n));
    } finally { block?.finished(); }
  }
  async function mock(route) {
    const { origin: host, pathname, searchParams } = new URL(route.request().url());
    if (host !== origin) return route.abort();
    if (!pathname.startsWith('/api/')) {
      const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html');
      if (!file.startsWith(dist + path.sep)) return route.abort();
      return route.fulfill({ path: file }).catch(() => route.abort());
    }
    if (pathname === '/api/users/profile') return ok(route, { id: '12', username: 'FixtureStudent', role: 'STUDENT' });
    // The independent chat drawer requests a 1000-row roster source on startup.
    if (pathname === '/api/students/my-courses/paged' && searchParams.get('size') === '1000') return ok(route, { items: [], total: 0 });
    if (pathname === '/api/students/my-courses/paged' || pathname === '/api/courses') {
      return ok(route, { items: rows, page: 1, size: 12, total: rows.length, totalPages: 1 });
    }
    if (pathname === '/api/students/assignments') {
      const id = Number(searchParams.get('courseId'));
      return respond(route, 'tasks', id, n => ({ items: [{ status: 'pending' }], total: id * 10 + n }));
    }
    if (pathname === '/api/files/related') {
      const id = Number(searchParams.get('relatedId'));
      return respond(route, 'files', id, n => [{ id, originalName: 'Files-' + label(id, n) + '.pdf' }]);
    }
    let m = pathname.match(/^\/api\/courses\/(\d+)$/);
    if (m) {
      const id = Number(m[1]);
      return respond(route, 'detail', id, n => ({ id, title: 'Detail-' + label(id, n) }));
    }
    m = pathname.match(/^\/api\/lessons\/course\/(\d+)(?:\/(student-progress|progress-percentage))?$/);
    if (m) {
      const id = Number(m[1]);
      if (m[2] === 'student-progress') return respond(route, 'progress', id, n => n === 1 ? [{ lessonId: id * 10, percentage: 100 }] : []);
      if (m[2]) return respond(route, 'alternate', id, () => 99);
      return respond(route, 'lessons', id, n => [{ id: id * 10, chapterId: 5, title: 'Lesson-' + label(id, n) }]);
    }
    m = pathname.match(/^\/api\/students\/courses\/(\d+)\/(progress|participants)$/);
    if (m) {
      const id = Number(m[1]);
      if (m[2] === 'progress') return respond(route, 'aggregate', id, n => ({ progress: id === 103 && n === 1 ? 0 : percent(id, n) }));
      return respond(route, 'roster', id, n => ({
        teachers: [{ id: id * 10 + n, name: 'Basic-' + label(id, n) }],
        classmates: [{ id: id * 100 + n, name: 'Student-' + label(id, n) }]
      }));
    }
    m = pathname.match(/^\/api\/users\/(\d+)\/profile$/);
    if (m) {
      const uid = Number(m[1]);
      return respond(route, 'profile', uid, () => ({ name: 'Profile-' + label(Math.floor(uid / 10), uid % 10), username: 'User' + uid }));
    }
    return ok(route, /unread.*count/i.test(pathname) ? 0 : []);
  }
  return { mock, count, hold, failed, calls, release: () => releases.forEach(fn => fn()) };
}

async function main() {
  const executablePath = process.env.CHROMIUM_EXECUTABLE;
  const binary = !executablePath && (await import(require.resolve('@sparticuz/chromium'))).default;
  const browser = await chromium.launch(executablePath ? { executablePath, headless: true } :
    { executablePath: await binary.executablePath(), args: binary.args, headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 1050 } });
    page.setDefaultTimeout(26000);
    await page.addInitScript(expected => {
      if (location.origin !== expected) return;
      localStorage.setItem('locale', 'zh-CN');
      localStorage.setItem('token', 'fixture-token');
    }, origin);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', { name, exact: true });
    const visible = name => page.getByText(name, { exact: true }).first().waitFor();
    const open = id => page.goto(origin + coursePath(id), { waitUntil: 'domcontentloaded' });
    const jump = async target => {
      await page.evaluate(path => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(path), target);
      await page.waitForURL(origin + target);
    };
    const viaList = async id => {
      await button('我的课程').click();
      await page.waitForURL(origin + '/student/courses');
      await page.getByRole('heading', { name: 'Course ' + id, exact: true }).click();
      await page.waitForURL(origin + coursePath(id));
    };
    async function ready(id, n = 1) {
      const key = label(id, n);
      for (const prefix of ['Detail-', 'Lesson-', 'Profile-', 'Student-']) await visible(prefix + key);
      await visible('Files-' + key + '.pdf');
      await visible('作业总计/待完成: ' + (id * 10 + n) + ' / 1');
      await visible((n === 1 ? 1 : 0) + ' / 1 已完成');
      await page.waitForFunction(width => document.querySelector('main .h-full.transition-all.duration-300.ease-out.rounded-full')?.style.width === width, percent(id, n) + '%');
    }
    async function run(name, action) {
      const ctx = fixture();
      await page.route('**/*', ctx.mock);
      try {
        const watchdog = new Promise((_, reject) => { setTimeout(() => reject(new Error('Fixture timed out: ' + name)), 60000).unref(); });
        await Promise.race([action(ctx), watchdog]);
        assert.deepEqual(errors, []);
        console.log('PASS', name, JSON.stringify(Object.fromEntries(ctx.calls)));
      } catch (error) {
        console.error('FAIL', name, page.url(), Object.fromEntries(ctx.calls), errors, await page.locator('body').innerText().catch(() => ''));
        throw error;
      } finally {
        ctx.release();
        await page.goto('about:blank', { waitUntil: 'commit' });
        await page.unroute('**/*', ctx.mock);
      }
    }
    await run('current lesson error across UI remount', async ({ failed }) => {
      failed.add('lessons102');
      await open(101);
      await ready(101);
      await viaList(102);
      await visible('failed-lessons102');
      await visible('Detail-102-1');
      await visible('Profile-102-1');
      if (before) await visible('Lesson-101-1');
      else {
        await visible('0 / 0 已完成');
        assert.doesNotMatch(await page.locator('main.flex-1').innerText(), /Lesson-/);
      }
    });

    await run('A→B→A old secondary reads', async ({ hold, count }) => {
      const first = ['tasks', 'files', 'aggregate', 'progress', 'roster'].map(kind => hold(kind, 103));
      await open(103);
      await Promise.all(first.map(block => block.started));
      await jump(coursePath(102));
      await ready(102);
      await page.goBack();
      await page.waitForURL(origin + coursePath(103));
      await ready(103, 2);
      await Promise.all(first.map(block => block.release()));
      await page.waitForTimeout(350);
      await ready(103, 2);
      assert.equal(count('alternate', 103), 0);
      assert.equal(count('profile', 1031), before ? 1 : 0);
      assert.equal(count('profile', 1032), 1);
    });
    await run('late profile and obsolete primary failures', async ({ hold, failed }) => {
      const profile = hold('profile', 1011);
      const old = ['detail', 'lessons'].map(kind => hold(kind, 104));
      failed.add('detail104');
      failed.add('lessons104');
      await open(101);
      await profile.started;
      await jump(coursePath(104));
      await Promise.all(old.map(block => block.started));
      await jump(coursePath(102));
      await ready(102);
      await Promise.all([profile, ...old].map(block => block.release()));
      await page.waitForTimeout(350);
      await ready(102);
      if (before) {
        await visible('failed-detail104');
        await visible('failed-lessons104');
      } else assert.doesNotMatch(await page.locator('body').innerText(), /failed-/);
      await button('继续学习').click();
      await page.waitForURL(origin + '/student/lessons/1020');
    });
    await run('same record, query only, modal and collapsed chapter', async ({ count }) => {
      await open(101);
      await ready(101);
      await button('收起').click();
      await jump(coursePath(101) + '?tab=one');
      await jump(coursePath(101) + '?tab=one#part');
      await button('展开').waitFor();
      for (const key of ['detail', 'lessons', 'aggregate', 'progress', 'tasks', 'files', 'roster']) assert.equal(count(key, 101), 1);
      await button('Student-101-1').click();
      await visible('查看资料');
      await jump(coursePath(102));
      // App keys the layout by route.path. Wait through out-in before asserting.
      await ready(102);
      for (const key of ['detail', 'lessons', 'aggregate', 'progress', 'tasks', 'files', 'roster']) assert.equal(count(key, 102), 1);
      await page.getByText('查看资料', { exact: true }).waitFor({ state: 'hidden' });
      await button('收起').waitFor();
      await button('课程作业').click();
      await page.waitForURL(origin + '/student/assignments?courseId=102');
    });
    await run('late primary reads across UI remount', async ({ hold, count }) => {
      const first = [hold('detail', 101), hold('lessons', 101)];
      await open(101);
      await Promise.all(first.map(block => block.started));
      await viaList(102);
      await ready(102);
      await Promise.all(first.map(block => block.release()));
      await page.waitForTimeout(350);
      if (before) {
        await visible('Detail-101-1');
        await visible('Lesson-101-1');
        await visible('Profile-102-1');
      } else await ready(102);
      assert.equal(count('aggregate', 101), 0);
    });
    await run('current detail error across UI remount', async ({ failed, count }) => {
      failed.add('detail102');
      await open(101);
      await ready(101);
      await viaList(102);
      await visible('failed-detail102');
      if (before) {
        await visible('Detail-101-1');
        await visible('Lesson-102-1');
      } else {
        await visible(retryDetail ? '暂时无法加载这门课程。' : '课程不存在');
        assert.doesNotMatch(await page.locator('main.flex-1').innerText(), /Detail-|Lesson-/);
        assert.equal(count('aggregate', 102), 0);
        if (retryDetail) {
          failed.delete('detail102');
          await button('重试').click();
          await visible('Detail-102-2');
          await visible('Lesson-102-2');
          await visible('Profile-102-1');
          assert.equal(count('aggregate', 102), 1);
          assert.equal(new URL(page.url()).pathname, coursePath(102));
        } else {
          await button('返回课程列表').click();
          await page.waitForURL(origin + '/student/courses');
        }
      }
    });
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
