// node notification-single-read-order.cjs <dist> [--before]
// Synthetic loopback only. Playwright 1.65.2 + @sparticuz/chromium 158.0.1 or CHROMIUM_EXECUTABLE.
// Exercise client ordering, not the server cache or the cause of any particular hosted run.
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
const dist = path.resolve(process.argv[2]);
const before = process.argv.includes('--before');
const origin = 'http://127.0.0.1:39843';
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
    const readCount = () => page.evaluate(() => window.fixtureNotifications.fetchUnreadCount());
    const unreadRows = () => page.evaluate(() => window.fixtureNotifications.notifications.filter(n => !n.isRead).map(n => n.id));
    const done = (n = 1) => page.waitForFunction(n => window.finished.length === n,n);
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
        if (pathname === '/api/notifications/6') return ok(items.find(i=>i.id==='6'));
        if (pathname === '/api/notifications/my') return ok(paged(items));
        const kind = {
          '/api/notifications/6/read': 'PUT',
          '/api/notifications/stats': 'stats',
          '/api/notifications/unread/count': 'count'
        }[pathname];
        if (!kind) { assert.equal(req.method(),'GET'); return ok([]); }
        assert.equal(req.method(), kind === 'PUT' ? 'PUT' : 'GET');
        if (failures.delete(kind)) {
          events.push(kind + '=503');
          return route.fulfill({status:503,json:{message:'synthetic unavailable'}});
        }
        if (kind === 'PUT') items.find(i=>i.id==='6').isRead=true;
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
        const viaBell = mode === 'bell';
        await page.goto(origin + (viaBell?'/student/courses':'/student/notifications/6'),{waitUntil:'domcontentloaded',timeout:45000});
        await badge.filter({hasText:/^1$/}).waitFor();
        const button=page.getByRole('button',{name:/标记.*已读/});
        if(viaBell){await bell.click();await entry.locator('.glass-dot').waitFor();}
        else await button.waitFor();
        await page.evaluate(() => {
          const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('notifications');
          window.fixtureNotifications = store; window.finished=[];
          store.$onAction(({name,after,onError}) => {
            if(name!=='markAsRead')return;
            after(()=>window.finished.push(store.stats.unreadCount));
            onError(()=>window.finished.push('failed'));
          });
        });
        await check(1);events.length=0;
        const count=hold('count'), stats=hold('stats');
        // Emulate stale positive responses only in cases testing the action's own clamp.
        stale=['same-action','later-failed','later-pending'].includes(mode);
        await (viaBell?entry:button).click();
        await Promise.all([count.wait(),stats.wait()]);await check(0);
        stale=false;
        const local=mode==='push-failed'||mode==='push-confirmed'||viaBell;
        let newer, session;
        if(local){
          const n=reminder(7);items.push(n);
          if(mode!=='push-confirmed') failures.add('count');
          await emit('new',n); await check(1);
        } else if(mode==='later-count'||mode==='later-stats'||mode==='later-zero'){
          if(mode!=='later-zero') items.push(reminder(7),reminder(8));
          // Drive independent successful count and stats snapshots through the public store actions.
          if(mode==='later-stats') await page.evaluate(()=>window.fixtureNotifications.fetchStats());
          else await readCount();
          await check(mode==='later-zero'?0:2);
        } else if(mode==='later-failed'){
          failures.add('count');await readCount();await check(0);
        } else if(mode==='later-pending'){
          items.push(reminder(7),reminder(8));
          newer=hold('count');session=readCount();await newer.wait();await check(0);
        }
        if(mode==='later-stats') {count.release();stats.release();}
        else {stats.release();count.release();}
        await done();
        const value=local?1:(mode==='later-count'||mode==='later-stats')?2:0;
        const expected=before?0:value;
        const final=await page.evaluate(()=>window.finished[0]);
        assert.equal(final,expected); events.push('action end='+final);
        if(!viaBell){
          // Detail route does not remount on click; inspect what the student actually sees.
          await check(expected);
          await page.getByText('已读',{exact:true}).waitFor();
        } else {
          // Routing to detail initializes a new bell, which may reconcile the count again.
          await page.waitForURL(u=>u.pathname==='/student/notifications/6');
          await page.getByText('已读',{exact:true}).waitFor();
        }
        if(local)assert.deepEqual(await unreadRows(),['7']);
        assert.ok(await page.evaluate(()=>window.fixtureNotifications.currentNotification.isRead));
        if(newer){newer.release();await session;await check(2);}
        assert.equal(await page.evaluate(()=>window.fixtureNotifications.stats.todayCount),mode==='later-stats'?3:17);
        for(const n of items)n.isRead=true;
        await readCount();await check(0);
        items.push(reminder(11));await readCount();await check(1);
        assert.equal(events.filter(e=>e==='PUT=ok').length,1);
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
    for (const mode of ['push-failed','push-confirmed','later-count','later-stats','later-zero','same-action','later-failed','later-pending','bell']) await run(mode);
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
