// node notification-event-watermark.cjs <dist> [--before]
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
  page.setDefaultTimeout(20000);
  await page.routeWebSocket('**/*',ws=>ws.close());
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
        if (!kind) { assert.equal(req.method(),'GET'); return ok([]); }
        assert.equal(req.method(), kind === 'PUT' ? 'PUT' : 'GET');
        if (failures.delete(kind)) {
          events.push(kind + '=503');
          return route.fulfill({status:503,json:{message:'synthetic unavailable'}});
        }
        if (kind === 'PUT') for (const item of items) item.isRead = true;
        const unreadCount = stale ? 4 : items.filter(i => !i.isRead).length;
        const snapshot = kind === 'PUT' ? {} : kind === 'stats' ?
          {totalCount:kind==='stats' && pending.has('stats') ? 41 : items.length, todayCount:kind==='stats' && pending.has('stats') ? 17 : items.length,unreadCount} : {unreadCount};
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
        const counts = () => page.evaluate(() => ({
          total:window.fixtureNotifications.stats.totalCount,today:window.fixtureNotifications.stats.todayCount
        }));
        const requestFromEvent = async item => {
          items.unshift(item);
          await emit('new',item);
        };
        const positive = mode === 'old-positive';
        if (mode.startsWith('unchanged-')) {
          // A replay or a new already-read row performs no local increment. A pending
          // successful count remains usable if the event's own refresh is unavailable.
          items.push(reminder(8));
          const old=hold('count'), waiting=readCount();
          await old.wait();
          failures.add('count');
          if(mode==='unchanged-duplicate') await emit('new',reminder(6));
          else await requestFromEvent({...reminder(9),isRead:true});
          await check(1);
          old.release(); await waiting; await check(2);
          assert.deepEqual(await unreadRows(),['6']);
          assert.equal(events.filter(e=>e==='count=503').length,1);
        } else if(mode==='no-mutation') {
          // A mere failed newer refresh cannot retire an older usable success.
          items.push(reminder(8));
          const old=hold('count'), waiting=readCount();
          await old.wait(); failures.add('count'); await readCount(); await check(1);
          old.release(); await waiting; await check(2);
        } else {
          const stats=hold('stats'), count=hold('count');
          stale=positive;
          await markAll.click();
          await Promise.all([stats.wait(),count.wait()]);
          await check(0);
          assert.deepEqual(await unreadRows(),[]);
          assert.notEqual((await counts()).total,41);
          stale=false;
          let own, delivered;
          const item=reminder(7);
          if(mode==='newer-confirmed-zero') {
            // The new count already reflects a read on another device. It is authoritative.
            items.unshift({...item,isRead:true}); await emit('new',item); await check(0);
          } else if(mode==='newer-pending') {
            own=hold('count');
            items.push(reminder(8));
            items.unshift(item);
            delivered=emit('new',item);
            await own.wait(); await check(1);
          } else {
            failures.add('count'); await requestFromEvent(item); await check(1);
            if(mode==='two-inserts') {
              failures.add('count'); await requestFromEvent(reminder(9)); await check(2);
            }
          }
          events.push('after event badge='+((await badge.allTextContents()).map(t=>t.trim())[0]||0));
          const eventValue=mode==='newer-confirmed-zero'?0:mode==='two-inserts'?2:1;
          const oldValue=positive?4:0;
          // Check the intermediate state too, not just the final badge after both snapshots.
          const first=mode==='count-first'?count:stats, last=first===stats?count:stats;
          const response=page.waitForResponse(r=>new URL(r.url()).pathname===(first===stats?'/api/notifications/stats':'/api/notifications/unread/count'));
          first.release();
          await (await response).finished();
          if(first===stats) await page.waitForFunction(()=>window.fixtureNotifications.stats.totalCount===41);
          await check(before && mode!=='newer-confirmed-zero'?oldValue:eventValue);
          last.release(); await done();
          await check(before && mode!=='newer-confirmed-zero'?oldValue:eventValue);
          events.push('after older reads badge='+((await badge.allTextContents()).map(t=>t.trim())[0]||0));
          assert.deepEqual(await counts(),{total:41,today:17});
          assert.deepEqual(await unreadRows(),mode==='two-inserts'?['9','7']:['7']);
          if(mode==='newer-pending'){own.release(); await delivered; await check(2);}
          // A new post-event HTTP refresh, including an actual zero, stays authoritative.
          for(const it of items) it.isRead=true;
          await readCount(); await check(0);
          items.push(reminder(10)); await readCount(); await check(1);
          assert.equal(events.filter(e=>e==='PUT=ok').length,1);
        }
        assert.equal(pending.size,0);
        assert.equal(failures.size,0);
        assert.deepEqual(errors,[]);
        console.log(mode + ': ' + events.join(' > '));
      } catch(e) {
        console.error(mode,events,errors,page.url()); throw e;
      } finally {
        for(const resume of gates) resume.release();
        await page.unrouteAll({behavior:'wait'});
      }
    }
    for (const mode of ['stats-first','count-first','newer-pending','newer-confirmed-zero','two-inserts','old-positive','unchanged-duplicate','unchanged-read','no-mutation']) await run(mode);
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
