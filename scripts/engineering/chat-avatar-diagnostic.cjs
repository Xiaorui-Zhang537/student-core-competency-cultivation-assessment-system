// node chat-avatar-diagnostic.cjs <dist> [--before]. Local synthetic data only.
// Playwright 1.65.2, @sparticuz/chromium 158.0.1 or CHROMIUM_EXECUTABLE.
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
const dist = path.resolve(process.argv[2]);
const before = process.argv.includes('--before');
const origin = 'http://127.0.0.1:39837';
const ok = (route, data) => route.fulfill({json: {code: 200, data}});
const fail = route => route.fulfill({status: 503, json: {message: 'fixture busy'}});
const paged = items => ({items, total: items.length, page: 1, size: 12, totalPages: 1});
const image = id => origin + '/avatar-' + id + '.png';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
function gate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return {wait, release};
}
async function main() {
  const executablePath = process.env.CHROMIUM_EXECUTABLE;
  const binary = !executablePath && (await import(require.resolve('@sparticuz/chromium'))).default;
  const browser = await chromium.launch(executablePath ? { executablePath, headless: true } :
    { executablePath: await binary.executablePath(), args: binary.args, headless: true });
  try {
    const page = await browser.newPage({serviceWorkers: 'block', reducedMotion: 'reduce', viewport: {width: 1440, height: 1050}});
    page.setDefaultTimeout(40000);
    await page.addInitScript(host => {
      if (location.origin !== host) return;
      localStorage.setItem('locale', 'zh-CN');
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem('token', 'fixture-only');
        sessionStorage.setItem('seeded', '1');
      }
    }, origin);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', {name, exact: true});
    const dialog = page.getByRole('dialog');
    const badge = page.locator('nav .glass-badge').filter({hasText:/^7$/}).first();
    const recentRow = name => dialog.getByText(name, {exact:true}).first().locator('xpath=ancestor::button[1]');
    const expectAvatar = async (name, src) => {
      const row = recentRow(name);
      await row.locator('img[src="' + src + '"]').waitFor();
    };
    const until = async (fn, name) => {
      const end = Date.now() + 40000;
      while (!fn()) {
        if (Date.now() > end) throw Error('Timed out waiting for ' + name);
        await page.waitForTimeout(60);
      }
    };
    async function run(mode) {
      const delayedFallback = mode === 'fallback';
      const teacher = mode === 'teacher' || delayedFallback || mode === 'logout';
      const admin = mode === 'admin';
      let user = {id: teacher ? '16' : admin ? '18' : '12', role: teacher ? 'TEACHER' : admin ? 'ADMIN' : 'STUDENT', username: 'FixtureActor'};
      const calls = [], requests = [], hold = gate();
      const count = key => calls.filter(x => x === key).length;
      const contacts = [
        {id:41, name:'Alfa'}, {id:42, name:'Bravo'}, {id:44, name:'Delta', avatar:image(44)}
      ];
      const retryCase = mode === 'retry' || mode === 'empty' || admin;
      if (retryCase) contacts.shift(); // Profile should be retried on explicit reopen, not the next contact loop.
      let retry = false;
      const mock = async route => {
        const req = route.request();
        const {origin:host, pathname, searchParams} = new URL(req.url());
        if (host !== origin) return route.abort();
        if (/^\/avatar-\d+\.png$/.test(pathname)) return route.fulfill({contentType:'image/png', body:pixel});
        if (!pathname.startsWith('/api/')) {
          const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html');
          if (!file.startsWith(dist + path.sep)) return route.abort();
          return route.fulfill({path:file}).catch(() => route.abort());
        }
        requests.push(req.method() + ' ' + pathname);
        if (pathname === '/api/users/profile') return ok(route, user);
        if (pathname === '/api/auth/login') {
          user = {id:'17', role:'STUDENT', username:'AnotherFixture'};
          return ok(route, {accessToken:'synthetic-next', refreshToken:'none', user});
        }
        if (pathname === '/api/auth/logout') return ok(route, {});
        if (pathname === '/api/chat/conversations/my') {
          calls.push('recent');
          return ok(route, paged([
            {id:101, peerId:41, peerUsername:'Alfa', unread:5, lastContent:'Hello', lastMessageAt:'2026-02-03T08:02:00Z'},
            {id:102, peerId:43, peerUsername:'Charlie', unread:2, peerAvatar:image(43), lastContent:'World', lastMessageAt:'2026-02-03T08:01:00Z'}
          ]));
        }
        if (pathname === '/api/students/my-courses/paged') return ok(route, paged(searchParams.get('size') === '1000' ? [{id:25, title:'Course 25'}] : []));
        if (pathname === '/api/students/courses/25/participants') {
          calls.push('roster');
          return ok(route, {classmates:contacts});
        }
        if (pathname === '/api/admin/courses') return ok(route, paged([{id:25, title:'Course 25'}]));
        if (pathname === '/api/admin/courses/25/students') {
          calls.push('roster');
          return ok(route, paged(contacts));
        }
        if (pathname === '/api/teachers/contacts') {
          calls.push('roster');
          return ok(route, {groups:[{courseId:25, courseTitle:'Course 25', students:contacts}]});
        }
        let m = pathname.match(/^\/api\/users\/(\d+)\/profile$/);
        if (m) {
          const id = Number(m[1]);
          calls.push('profile' + id);
          if (id === 41) {
            if (!delayedFallback) await hold.wait;
            if (user.id === '17') return ok(route, {avatar:image(241)});
            if (teacher || ((mode === 'retry' || admin) && !retry)) return fail(route);
            if (mode === 'empty' && !retry) return ok(route, {});
          }
          return ok(route, {avatarUrl:image(id)});
        }
        m = pathname.match(/^\/api\/teachers\/students\/(\d+)$/);
        if (m) {
          calls.push('fallback' + m[1]);
          if (delayedFallback) await hold.wait;
          return ok(route, {studentAvatar:image(100 + Number(m[1]))});
        }
        if (pathname === '/api/notifications/stream') return route.fulfill({status:204,body:''});
        if (pathname === '/api/notifications/my') return ok(route, paged([]));
        return ok(route, /unread.*count/i.test(pathname) ? 0 : []);
      };
      await page.route('**/*', mock);
      try {
        await page.goto(origin + (teacher ? '/teacher/courses' : admin ? '/admin/help' : '/student/courses'), {waitUntil:'domcontentloaded'});
        await until(() => count(delayedFallback ? 'fallback41' : 'profile41') >= 1, 'first avatar');
        await badge.waitFor();
        assert.equal(count('profile41'),1);
        if (mode === 'logout') {
          await button('我').click();
          await button('退出登录').click();
          await page.waitForURL(origin + '/auth/login');
          assert.equal(await page.evaluate(() => localStorage.getItem('token')), null);
          const released = page.waitForResponse(res => new URL(res.url()).pathname === '/api/users/41/profile');
          hold.release();
          await released;
          await page.locator('input#username').fill('AnotherFixture');
          await page.locator('input#password').fill('local-fixture');
          assert.equal(count('fallback41'),0);
          if (!before) assert.equal(count('profile42'),0);
          const firstCalls = calls.slice();
          const loggedIn = page.waitForResponse(res => new URL(res.url()).pathname === '/api/users/profile');
          await page.locator('form button[type=submit]').click();
          await loggedIn;
          await page.waitForURL(origin + '/student/dashboard');
          await badge.waitFor();
          await button('聊天').click();
          await expectAvatar('Alfa', image(241));
          assert.deepEqual(errors, []);
          console.log('PASS', mode, JSON.stringify(firstCalls), 'fresh actor avatar');
          return;
        }
        await button('聊天').click();
        await dialog.waitFor();
        await expectAvatar('Charlie', image(43));
        await until(() => count('roster') === 2 && count('profile42') > 0, 'independent contact');
        await button('联系人').click();
        await expectAvatar('Bravo', image(42));
        await expectAvatar('Delta', image(44));
        const concurrent = count('profile41');
        console.log('held', mode, JSON.stringify(calls));
        assert.equal(count('recent'),2);
        assert.equal(count('profile43') + count('profile44'),0);
        assert.equal(count('fallback41'), delayedFallback ? concurrent : 0);
        assert.equal(count('profile42'),1);
        if (before) assert.ok(concurrent > 1);
        else assert.equal(concurrent,1);
        if (retryCase) {
          const firstReply = page.waitForResponse(res => new URL(res.url()).pathname === '/api/users/41/profile');
          hold.release();
          await firstReply;
          await button('最近').click();
          await page.keyboard.press('Escape');
          await badge.waitFor();
          assert.equal(count('fallback41'),0);
          assert.equal(count('profile41'),concurrent);
          retry = true;
          await button('聊天').click();
          await expectAvatar('Alfa', image(41));
          assert.equal(count('profile41'),concurrent + 1);
          assert.deepEqual(errors, []);
          console.log('PASS', mode, JSON.stringify(calls));
          return;
        }
        hold.release();
        await expectAvatar('Alfa', image(teacher ? 141 : 41));
        await button('最近').click();
        await expectAvatar('Alfa', image(teacher ? 141 : 41));
        await page.keyboard.press('Escape');
        await badge.waitFor();
        assert.equal(count('fallback41'), teacher ? concurrent : 0);
        assert.equal(count('profile41'), concurrent);
        if (mode === 'student') {
          await button('聊天').click();
          await until(() => count('roster') === 3, 'reopened list');
          await expectAvatar('Alfa', image(41));
          await recentRow('Charlie').getByTitle('置顶', {exact:true}).click();
          await recentRow('Charlie').getByTitle('取消置顶', {exact:true}).waitFor();
          await recentRow('Charlie').getByTitle('取消置顶', {exact:true}).click();
          await recentRow('Charlie').getByTitle('删除', {exact:true}).click();
          await dialog.getByText('Charlie', {exact:true}).waitFor({state:'hidden'});
          assert.equal(requests.filter(x => x === 'PUT /api/chat/conversations/102/archive').length, 1);
          await page.keyboard.press('Escape');
          await page.locator('nav .glass-badge').filter({hasText:/^5$/}).first().waitFor();
          assert.equal(count('profile41'),concurrent);
        }
        assert.deepEqual(errors, []);
        console.log('PASS', mode, JSON.stringify(calls));
      } catch (e) {
        console.log('FAIL', mode, page.url(), requests, calls, errors, await page.locator('body').innerText());
        throw e;
      } finally {
        hold.release();
        await page.goto('about:blank');
        await page.unroute('**/*', mock);
      }
    }
    for (const mode of ['student','admin','fallback','teacher','retry','empty','logout']) await run(mode);
  } finally { await browser.close(); }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
