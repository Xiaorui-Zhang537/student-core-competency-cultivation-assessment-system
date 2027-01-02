// node notification-delete-order.cjs <dist> [--before]
// Synthetic loopback only. Playwright 1.65.2 + @sparticuz/chromium 158.0.1 or CHROMIUM_EXECUTABLE.
// Exercise client ordering, not the server cache or the cause of any particular hosted run.
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
const dist = path.resolve(process.argv[2]);
const before = process.argv.includes('--before');
const origin = 'http://127.0.0.1:39847';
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
      const items = [reminder(6),reminder(8)], events = [];
      const cached=['double-failure','stale-detail-read','read-cached','other-detail'].includes(mode);
      if(mode==='read-cached')items[0].isRead=true;
      const shown=()=>page.locator('.notification-center .notification-item');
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
        if (/^\/api\/notifications\/(6|8)$/.test(pathname) && req.method()==='GET')
          return ok(items.find(i=>i.id===pathname.split('/').at(-1)));
        if (pathname === '/api/notifications/my') return ok(paged(items));
        const kind = {
          '/api/notifications/6':'DELETE','/api/notifications/stats':'stats','/api/notifications/unread/count':'count'
        }[pathname];
        if (!kind) { assert.equal(req.method(),'GET'); return ok([]); }
        assert.equal(req.method(),kind==='DELETE'?'DELETE':'GET');
        const failed=failures.delete(kind);
        if(kind==='DELETE'&&!failed){const i=items.findIndex(n=>n.id==='6');assert.notEqual(i,-1);items.splice(i,1);}
        const unreadCount=stale?4:items.filter(n=>!n.isRead).length;
        const snapshot=kind==='DELETE'?{}:kind==='stats'?{totalCount:items.length,todayCount:items.length,unreadCount}:{unreadCount};
        const log=kind+'='+(failed?'503':kind==='DELETE'?'ok':unreadCount);
        const block = pending.get(kind);
        if (block) {
          pending.delete(kind);
          events.push('hold ' + log);
          block.entered.release();
          await block.resume.wait;
        }
        events.push(log);
        return failed?route.fulfill({status:503,json:{message:'synthetic unavailable'}}):ok(snapshot);
      };
      await page.route('**/*',mock);
      try {
        if(cached){
          const which=mode==='other-detail'?'8':'6';
          await page.goto(origin+'/student/notifications/'+which,{waitUntil:'networkidle'});
          await page.getByRole('button',{name:/返回通知中心/}).waitFor();
          // A read from elsewhere becomes visible when the list refreshes; the retained detail can be older.
          if(mode==='stale-detail-read')items[0].isRead=true;
          await page.getByRole('button',{name:/返回通知中心/}).click();
          await page.waitForURL(u=>u.pathname==='/student/notifications');
        } else await page.goto(origin+'/student/notifications',{waitUntil:'networkidle'});
        const remove=shown().first().getByTitle('删除',{exact:true});
        await remove.waitFor();
        await page.waitForLoadState('networkidle');
        await page.evaluate(()=>{
          const store=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('notifications');
          window.fixtureNotifications=store;window.finished=[];
          store.$onAction(({name,after,onError})=>{
            if(name!=='deleteNotification')return;
            after(()=>window.finished.push(store.stats.unreadCount));
            onError(()=>window.finished.push('failed'));
          });
        });
        const cachedId=()=>page.evaluate(()=>window.fixtureNotifications.currentNotification?.id??null);
        assert.equal(await cachedId(),!cached?null:mode==='other-detail'?'8':'6');
        assert.equal(await shown().count(),2);
        const starts=['stale-detail-read','read-cached'].includes(mode)?1:2;
        await check(starts);events.length=0;
        const click=async(accept=true)=>{
          page.once('dialog',async dialog=>{
            assert.equal(dialog.type(),'confirm');
            if(accept)await dialog.accept();else await dialog.dismiss();
          });
          await remove.click();
        };
        if(mode==='failed-retry'){
          await click(false);await check(2);assert.equal(events.length,0);assert.equal(await shown().count(),2);
          failures.add('DELETE');await click();await done();
          await check(2);assert.equal(await shown().count(),2);assert.deepEqual(events,['DELETE=503']);
          await page.evaluate(()=>window.finished=[]);
        }
        const count=hold('count'), stats=hold('stats');
        const failedRefresh=mode==='double-failure'||mode==='stale-detail-read'||mode==='read-cached'||mode==='other-detail';
        if(failedRefresh){failures.add('count');failures.add('stats');}
        stale=['own-stale','later-failed','later-pending'].includes(mode);
        await click();await Promise.all([count.wait(),stats.wait()]);
        assert.equal(await shown().count(),1);
        assert.equal(await cachedId(),mode==='other-detail'?'8':null);
        const immediate=before&&['double-failure','stale-detail-read'].includes(mode)?0:1;
        await check(immediate);events.push('local='+immediate);
        assert.deepEqual(await unreadRows(),['8']);
        stale=false;
        let newer,request;
        let end=immediate;
        if(mode==='push-failed'||mode==='push-confirmed'){
          const n=reminder(7);items.push(n);
          if(mode==='push-failed')failures.add('count');
          await emit('new',n);await check(2);end=before?1:2;
        }else if(mode==='later-count'||mode==='later-stats'){
          items.push(reminder(9),reminder(10));
          if(mode==='later-count')await readCount();else await page.evaluate(()=>window.fixtureNotifications.fetchStats());
          await check(3);end=before?1:3;
        }else if(mode==='later-zero'){
          items[0].isRead=true;await readCount();await check(0);end=0;
        }else if(mode==='later-failed'){
          failures.add('count');await readCount();await check(1);
        }else if(mode==='later-pending'){
          items.push(reminder(9));newer=hold('count');request=readCount();await newer.wait();await check(1);
        }
        stats.release();count.release();await done();
        assert.equal(await page.evaluate(()=>window.finished[0]),end);await check(end);
        events.push('end='+end);
        assert.equal(await shown().count(),mode.startsWith('push-')?2:1);
        if(newer){newer.release();await request;await check(2);}
        assert.equal(events.filter(e=>e==='DELETE=ok').length,1);
        assert.equal(pending.size,0);assert.equal(failures.size,0);assert.deepEqual(errors,[]);
        console.log(mode+': '+events.join(' > '));
      } catch(e) {
        console.error(mode,events,errors,page.url()); throw e;
      } finally {
        for(const resume of gates) resume.release();
        await page.unrouteAll({behavior:'wait'});
      }
    }
    for (const mode of ['double-failure','stale-detail-read','read-cached','other-detail','push-failed','push-confirmed','later-count','later-stats','later-zero','own-stale','later-failed','later-pending','failed-retry']) await run(mode);
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
