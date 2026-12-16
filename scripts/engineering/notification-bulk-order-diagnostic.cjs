// node notification-bulk-order-diagnostic.cjs <dist> [--before]
// Synthetic loopback only. Playwright 1.65.2 + @sparticuz/chromium 158.0.1 or CHROMIUM_EXECUTABLE.
// Exercise client ordering, not the server cache or the cause of any particular hosted run.
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
const dist = path.resolve(process.argv[2]);
const before = process.argv.includes('--before');
const origin = 'http://127.0.0.1:39839';
const paged = items => ({items, total: items.length, page: 1, size: 12, totalPages: 1});
const reminder = id => ({id:String(id), title:'作业提醒 ' + id, content:'合成通知 ' + id, type:'assignment',
  priority:'normal', createdAt:'2026-01-03T08:02:00Z', isRead:false});
function gate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return {wait, release};
}
async function main() {
  const executablePath = process.env.CHROMIUM_EXECUTABLE;
  const binary = !executablePath && (await import(require.resolve('@sparticuz/chromium'))).default;
  const browser = await chromium.launch(executablePath ? {executablePath, headless:true} :
    {executablePath:await binary.executablePath(), args:binary.args, headless:true});
  const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1440,height:1050}});
  page.setDefaultTimeout(15000);
  try {
    await page.addInitScript(host => {
      if (location.origin !== host) return;
      localStorage.setItem('locale', 'zh-CN');
      localStorage.setItem('token', 'fixture-only');
      // Keep the production SSE listeners; deliver local events in a controlled order.
      window.EventSource = class {
        constructor() {
          this.handlers = {};
        }
        get [Symbol.toStringTag]() { return 'EventSource'; }
        addEventListener(type, handler) { this.handlers[type] = handler; if (type === 'stats') window.fixtureStream = this; }
        close() { this.handlers = {}; }
        send(type, data) { return this.handlers[type](new MessageEvent(type, {data:JSON.stringify(data)})); }
      };
    }, origin);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    const bell = page.getByRole('button', {name:'通知中心',exact:true});
    const badge = page.locator('.notification-bell .glass-badge');
    const entry = page.locator('.notification-dropdown .notification-item').first();
    const check = async expected => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      assert.deepEqual((await badge.allTextContents()).map(t => t.trim()), expected ? [String(expected)] : []);
    };
    const emit = (type, data) => page.evaluate(([t,d]) => window.fixtureStream.send(t,d), [type,data]);
    const panel = page.locator('.notification-dropdown');
    const markAll = panel.getByRole('button',{name:/^全部(?:标记)?已读$/});
    const readCount = () => page.evaluate(() => window.fixtureNotifications.fetchUnreadCount());
    const unreadRows = () => page.evaluate(() => window.fixtureNotifications.notifications.filter(n => !n.isRead).map(n => n.id));
    const reopen = async () => {
      // The teleported panel closes on click (click-outside), before the action settles.
      await panel.waitFor({state:'hidden'});
      await bell.click();
      await entry.locator('.glass-dot').waitFor();
    };
    const done = (n = 1) => page.waitForFunction(n => window.finished.length === n,n);
    // Drive only the production Date.now() deadline; keep real browser timers and animation frames.
    const clock = offset => page.evaluate(t => { Date.now = () => t; }, Date.UTC(2026,5,1) + offset);
    async function run(mode) {
      const items = [reminder(6)], events = [];
      const failures = new Set(), pending = new Map(), gates = [];
      let stale = false;
      function hold(kind) {
        const entered = gate(), resume = gate();
        pending.set(kind,{entered,resume});
        gates.push(resume);
        return {
          release: resume.release,
          async wait() {
            let timer;
            try {
              await Promise.race([entered.wait, new Promise((_,reject) => {
                timer = setTimeout(() => reject(Error('No ' + kind + ' request')), 10000);
              })]);
            } finally { clearTimeout(timer); }
          }
        };
      }
      const mock = async route => {
        const req = route.request();
        const {origin:host,pathname} = new URL(req.url());
        if (host !== origin) return route.abort();
        if (!pathname.startsWith('/api/')) {
          const file = path.resolve(dist,path.extname(pathname) ? '.' + pathname : 'index.html');
          if (!file.startsWith(dist + path.sep)) return route.abort();
          return route.fulfill({path:file}).catch(() => route.abort());
        }
        const ok = data => route.fulfill({json:{code:200,data}});
        if (pathname === '/api/users/profile') return ok({id:'12',role:'STUDENT',username:'FixtureActor'});
        if (pathname === '/api/students/my-courses/paged' || pathname === '/api/chat/conversations/my') return ok(paged([]));
        if (pathname === '/api/notifications/my') return ok(paged(items));
        const kind = {
          '/api/notifications/all/read': 'PUT',
          '/api/notifications/stats': 'stats',
          '/api/notifications/unread/count': 'count'
        }[pathname];
        if (!kind) return ok([]);
        assert.equal(req.method(), kind === 'PUT' ? 'PUT' : 'GET');
        if (failures.delete(kind)) {
          events.push(kind + '=503');
          return route.fulfill({status:503,json:{message:'synthetic unavailable'}});
        }
        if (kind === 'PUT') for (const item of items) item.isRead = true;
        const unreadCount = stale ? 1 : items.filter(i => !i.isRead).length;
        const snapshot = kind === 'PUT' ? {} : kind === 'stats' ?
          {totalCount:items.length,todayCount:items.length,unreadCount} : {unreadCount};
        const log = kind + '=' + (kind === 'PUT' ? 'ok' : unreadCount);
        const block = pending.get(kind);
        if (block) {
          pending.delete(kind);
          events.push('hold ' + log);
          block.entered.release();
          await block.resume.wait;
        }
        events.push(log);
        return ok(snapshot);
      };
      const arrival = async id => {
        const item = reminder(id);
        items.unshift(item);
        events.push('new ' + id);
        await emit('new',item);
        await check(1);
        assert.equal(events.at(-1),'count=1');
      };
      await page.route('**/*',mock);
      try {
        await page.goto(origin + '/student/courses',{waitUntil:'domcontentloaded',timeout:45000});
        await badge.filter({hasText:/^1$/}).waitFor();
        await bell.click();
        await entry.locator('.glass-dot').waitFor();
        await check(1);
        // Observe completion without replacing the production action. Every PUT starts from the bell.
        await page.evaluate(() => {
          const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('notifications');
          window.fixtureNotifications = store;
          window.finished = [];
          store.$onAction(({name,after,onError}) => {
            if (name !== 'markAllAsRead') return;
            after(() => window.finished.push('ok'));
            onError(() => window.finished.push('failed'));
          });
        });
        await clock(0);
        events.length = 0;
        if (mode === 'failed-put-retry') {
          failures.add('PUT');
          await markAll.click();
          await done();
          await check(1);
          assert.deepEqual(await unreadRows(),['6']);
          assert.deepEqual(events,['PUT=503']);
          await reopen();
          await markAll.click();
          await done(2);
          await check(0);
        } else if (mode === 'no-new') {
          stale = true;
          const block = hold('count');
          await markAll.click();
          await block.wait();
          await check(0);
          assert.deepEqual(await unreadRows(),[]);
          block.release();
          await done();
          await check(0);
          assert.ok(events.includes('stats=1') && events.includes('count=1'));
          await clock(7999);
          await readCount();
          await check(0);
          await clock(8000);
          await readCount();
          await check(1);
        } else if (mode === 'delayed-positive') {
          stale = true;
          const block = hold('count');
          await markAll.click();
          await block.wait();
          await check(0);
          await clock(8100);
          block.release();
          await done();
          await check(0);
        } else if (mode.startsWith('session-')) {
          const block = hold(mode === 'session-put' ? 'PUT' : 'stats');
          await markAll.click();
          await block.wait();
          await check(mode === 'session-put' ? 1 : 0);
          // Simulate a different session and a fresh count, not an actual account login.
          await page.evaluate(() => localStorage.setItem('token','fixture-next'));
          items.splice(0,items.length,reminder(8),reminder(9));
          await clock(8100);
          await page.evaluate(() => window.fixtureNotifications.fetchNotifications(true));
          await readCount();
          await check(2);
          block.release();
          await done();
          await check(before ? 0 : 2);
          const unread = await page.evaluate(() => window.fixtureNotifications.notifications.filter(n => !n.isRead).length);
          assert.equal(unread,before && mode === 'session-put' ? 0 : 2);
        } else {
          const kind = mode.startsWith('hold-count') ? 'count' : 'stats';
          if (mode.endsWith('-503')) failures.add(kind === 'count' ? 'stats' : 'count');
          const first = hold(kind);
          await markAll.click();
          await first.wait();
          await check(0);
          assert.deepEqual(await unreadRows(),[]);
          await arrival(7);
          assert.deepEqual(await unreadRows(),['7']);
          if (mode === 'overlap') {
            // Two successes at the same wall clock. Older cleanup cannot own the newer guard.
            await reopen();
            const second = hold('stats');
            await markAll.click();
            await second.wait();
            await check(0);
            await clock(8100);
            items.unshift(reminder(8));
            await readCount();
            await check(1);
            first.release();
            await done();
            await check(before ? 0 : 1);
            items[0].isRead = true;
            await arrival(9);
            second.release();
            await done(2);
            await check(before ? 0 : 1);
          } else {
            await emit('new',reminder(7));
            await check(1);
            first.release();
            await done();
            await check(before ? 0 : 1);
            assert.equal(await page.evaluate(() => window.fixtureNotifications.notifications.filter(n => !n.isRead).length),1);
            events.push('final badge=' + (before ? 0 : 1));
          }
        }
        await panel.waitFor({state:'hidden'});
        const outcomes = await page.evaluate(() => window.finished);
        const expected = mode === 'failed-put-retry' ? ['failed','ok'] : mode === 'overlap' ? ['ok','ok'] : ['ok'];
        assert.deepEqual(outcomes,expected);
        assert.equal(events.filter(e => e.startsWith('PUT=')).length,expected.length);
        assert.deepEqual(errors,[]);
        assert.equal(pending.size,0);
        assert.equal(failures.size,0);
        console.log(mode + ': ' + events.join(' > '));
      } catch (e) {
        console.error(mode,events,errors,page.url(),(await page.locator('body').innerText()).slice(0,500));
        throw e;
      } finally {
        for (const resume of gates) resume.release();
        await page.unrouteAll({behavior:'wait'});
      }
    }
    for (const mode of ['no-new','delayed-positive','session-put','session-refresh','overlap',
      'hold-stats','hold-count','hold-stats-503','hold-count-503','failed-put-retry']) await run(mode);
    console.log(before ? 'Baseline reproduced' : 'Candidate passed');
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
