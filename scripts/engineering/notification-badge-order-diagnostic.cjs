// node notification-badge-order-diagnostic.cjs <dist> [--before]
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
    const start = (type, data) => page.evaluate(([t,d]) => { window.pendingEvent = window.fixtureStream.send(t,d); }, [type,data]);
    const finish = () => page.evaluate(() => window.pendingEvent);
    // For isolated controls only, run public actions of this page's production store.
    const call = (action, arg, pending = false) => page.evaluate(([action,arg,pending]) => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('notifications');
      if (action === 'statsSnapshot') return {...store.stats};
      const result = store[action](arg);
      if (pending) window.pendingEvent = result;
      else return result;
    }, [action,arg,pending]);
    async function run(mode) {
      const events = [], queue = [], items = [reminder(6)];
      const failures = new Set();
      const checked = [];
      let stale = false;
      const hold = endpoint => {
        const entered = gate(), proceed = gate();
        queue.push({endpoint,entered,proceed});
        return {
          async entered() {
            let timer;
            try {
              await Promise.race([entered.wait, new Promise((_,reject) => {
                timer = setTimeout(() => reject(Error('No ' + endpoint + ' request')), 10000);
              })]);
            } finally { clearTimeout(timer); }
          },
          release:proceed.release
        };
      };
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
        if (pathname === '/api/notifications/6/read' && req.method() === 'PUT') {
          events.push('PUT 6');
          items.find(i => i.id === '6').isRead = true;
          return ok({});
        }
        if (pathname === '/api/notifications/10/read' && req.method() === 'PUT') {
          events.push('PUT 10');
          items.find(i => i.id === '10').isRead = true;
          return ok({});
        }
        if (pathname === '/api/notifications/all/read' && req.method() === 'PUT') {
          events.push('PUT all');
          for (const item of items) item.isRead = true;
          return ok({});
        }
        if (pathname === '/api/notifications/8' && req.method() === 'DELETE') {
          events.push('DELETE 8');
          items.splice(items.findIndex(i => i.id === '8'),1);
          return ok({});
        }
        if (pathname === '/api/notifications/6') {
          events.push('detail 6');
          return ok(items.find(i => i.id === '6'));
        }
        if (pathname === '/api/notifications/unread/count' || pathname === '/api/notifications/stats') {
          const name = pathname.endsWith('stats') ? 'stats' : 'count';
          if (failures.delete(name)) {
            events.push(name + '=503');
            return route.fulfill({status:503,json:{message:'synthetic unavailable'}});
          }
          const value = stale ? 1 : items.filter(i => !i.isRead).length;
          const snapshot = name === 'stats' ? {totalCount:items.length,todayCount:items.length,unreadCount:value} : {unreadCount:value};
          const idx = queue.findIndex(item => item.endpoint === name);
          if (idx !== -1) {
            const pending = queue.splice(idx,1)[0];
            events.push('held ' + name + '=' + value);
            pending.entered.release();
            await pending.proceed.wait;
          }
          events.push(name + '=' + value);
          return ok(snapshot);
        }
        return ok([]);
      };
      await page.route('**/*',mock);
      try {
        await page.goto(origin + '/student/courses',{waitUntil:'domcontentloaded'});
        await badge.filter({hasText:/^1$/}).waitFor();
        await bell.click();
        await entry.locator('.glass-dot').waitFor();
        await check(1);
        { // Replay a duplicate SSE notification (count), or a stats hint (stats).
          const old = hold(mode);
          if (mode === 'count') await start('new', reminder(6));
          else await start('stats',{});
          await old.entered();
          await entry.click();
          await page.waitForURL(u => u.pathname === '/student/notifications/6');
          await page.getByText('已读', {exact:true}).waitFor();
          await page.locator('.whitespace-pre-line',{hasText:'合成通知 6'}).waitFor();
          await check(0);
          assert.equal(events.filter(v => v === 'PUT 6').length,1);
          assert.ok(events.includes('count=0') && events.includes('stats=0'));
          old.release();
          await finish();
          await check(before ? 1 : 0);
        }
        console.log(mode + ': ' + events.join(' > ') + '; final UI=' + (before ? '1' : 'hidden'));
        await emit('stats',{});
        await check(0);
        if (mode === 'count') {
          const zero = hold('count');
          await call('fetchUnreadCount',null,true);
          await zero.entered();
          items.push(reminder(7));
          await emit('new',reminder(7));
          await check(1);
          zero.release();
          await finish();
          await check(before ? 0 : 1);
          await emit('new',reminder(7));
          await check(1);
          checked.push('new SSE with confirmed count vs stale zero, duplicate');
          items[1].isRead = true;
          await emit('update',{id:'7',isRead:true});
          await check(0);
          checked.push('SSE read update');

          items.push(reminder(8));
          const usable = hold('count');
          await call('fetchUnreadCount',null,true);
          await usable.entered();
          failures.add('stats');
          await call('fetchStats');
          await check(0);
          usable.release();
          await finish();
          await check(1);
          checked.push('newer failure keeps older success');

          const previous = hold('count');
          await call('fetchUnreadCount',null,true);
          await previous.entered();
          items[2].isRead = true;
          await call('fetchStats');
          await check(0);
          previous.release();
          await finish();
          await check(before ? 1 : 0);
          checked.push('new stats beats old count');

          items[2].isRead = false;
          await emit('new',reminder(8));
          await check(1);
          const preDelete = hold('count');
          await call('fetchUnreadCount',null,true);
          await preDelete.entered();
          failures.add('stats');
          await call('deleteNotification','8');
          await check(0);
          preDelete.release();
          await finish();
          await check(before ? 1 : 0);
          checked.push('delete with successful count, failed stats');
        } else {
          items.push(reminder(7));
          const previous = hold('stats');
          await call('fetchStats',null,true);
          await previous.entered();
          items[1].isRead = true;
          await call('fetchUnreadCount');
          await check(0);
          previous.release();
          await finish();
          await check(before ? 1 : 0);
          const snapshot = await call('statsSnapshot');
          assert.equal(snapshot.totalCount,2);
          assert.equal(snapshot.todayCount,2);
          checked.push('new count beats old stats, preserves non-badge fields');
          await call('fetchUnreadCount');

          items.push(reminder(8));
          const previousActor = hold('stats');
          await call('fetchStats',null,true);
          await previousActor.entered();
          await page.evaluate(() => localStorage.setItem('token','fixture-next'));
          previousActor.release();
          await finish();
          await check(before ? 1 : 0);
          assert.equal((await call('statsSnapshot')).totalCount, before ? 3 : 2);
          await call('fetchStats');
          await check(1);
          checked.push('in-flight session change, subsequent refresh');

          await call('fetchNotifications',true);
          const oldTotals = hold('stats');
          await call('fetchStats',null,true);
          await oldTotals.entered();
          items.push(reminder(9));
          await call('fetchStats');
          await check(2);
          oldTotals.release();
          await finish();
          await check(before ? 1 : 2);
          assert.equal((await call('statsSnapshot')).totalCount, before ? 3 : 4);
          checked.push('new stats beats old stats including totals');

          await call('markAllAsRead');
          await check(0);
          items.push(reminder(10));
          await call('fetchUnreadCount');
          await check(0);
          await emit('new',reminder(10));
          await check(1);
          checked.push('existing mark-all zero guard, new SSE unlock');
          stale = true; // Only this action's own pair reports a lagging count.
          await call('markAsRead','10');
          assert.equal(events.filter(event => event === 'PUT 10').length,1);
          await check(0);
          stale = false;
          items.push(reminder(11));
          await call('fetchUnreadCount');
          await check(1);
          checked.push('single-read optimistic clamp, later positive count');
        }
        assert.deepEqual(errors,[]);
        assert.equal(queue.length,0);
        assert.equal(failures.size,0);
        console.log(mode + ' controls: ' + checked.join('; '));
      } catch (e) {
        console.error(mode,events,errors,page.url(),(await page.locator('body').innerText()).slice(0,500));
        throw e;
      } finally {
        await page.unroute('**/*',mock);
      }
    }
    for (const mode of ['count','stats']) await run(mode);
    console.log(before ? 'Baseline reproduced' : 'Candidate passed');
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
