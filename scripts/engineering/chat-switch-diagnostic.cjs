// node chat-switch-diagnostic.cjs <dist> [--before]. All routes intercepted locally.
// Playwright 1.65.2 + @sparticuz/chromium 158.0.1 or CHROMIUM_EXECUTABLE.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const dist = path.resolve(process.argv[2]);
const before = process.argv.includes('--before');
const origin = 'http://127.0.0.1:39841';
const image = id => origin + '/avatar-' + id + '.png';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const paged = items => ({items, total:items.length, page:1, size:100, totalPages:1});
const ok = (route,data) => route.fulfill({json:{code:200,data}});
const peers = [
  {id:41, name:'Alfa', avatar:image(41), courseId:25},
  {id:42, name:'Bravo', avatar:image(42)},
  {id:43, name:'Charlie', avatar:image(43), courseId:25},
  {id:44, name:'Delta', avatar:image(44), courseId:25},
  {id:45, name:'Echo', courseId:25}
];
function gate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return {wait, release};
}
async function main() {
  const executablePath = process.env.CHROMIUM_EXECUTABLE;
  const binary = !executablePath && (await import(require.resolve('@sparticuz/chromium'))).default;
  const browser = await chromium.launch(executablePath ? {executablePath, headless:true} :
    {executablePath: await binary.executablePath(), args: binary.args, headless:true});
  const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1440,height:1050}});
  page.setDefaultTimeout(30000);
  const log = [], errors = [], unread = new Set([41,42,43]);
  let round = 'initial', fail = 0, primaryEmpty = false, holdProfile, holdFailure;
  let failureStatus = 503;
  const count = event => log.filter(x => x === event).length;
  const match = prefix => log.filter(x => x.startsWith(prefix));
  const until = async (fn, reason) => {
    const end = Date.now() + 20000;
    while (!fn()) {
      if (Date.now() > end) throw Error('Timed out: ' + reason);
      await page.waitForTimeout(30);
    }
  };
  try {
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(host => {
      if (location.origin !== host) return;
      localStorage.setItem('token', 'synthetic-only');
      localStorage.setItem('locale', 'zh-CN');
    }, origin);
    await page.route('**/*', async route => {
      const req = route.request();
      const {origin:host, pathname, searchParams} = new URL(req.url());
      if (host !== origin) return route.abort();
      if (/^\/avatar-\d+\.png$/.test(pathname)) return route.fulfill({contentType:'image/png', body:pixel});
      if (!pathname.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html');
        if (!file.startsWith(dist + path.sep)) return route.abort();
        return route.fulfill({path:file}).catch(() => route.abort());
      }
      if (pathname === '/api/users/profile') return ok(route, {id:'12', role:'STUDENT', username:'FixtureActor'});
      if (pathname === '/api/students/my-courses/paged') {
        if (searchParams.get('size') !== '1000') return ok(route,paged([]));
        log.push('courses');
        return ok(route, paged([{id:25, title:'Course 25'},{id:26, title:'Course 26'}]));
      }
      if (pathname === '/api/students/courses/25/participants') {
        log.push('roster25');
        return ok(route, {classmates:peers});
      }
      if (pathname === '/api/students/courses/26/participants') {
        log.push('roster26');
        return ok(route, {classmates:[{id:41, name:'Alfa26', avatar:image(41)}]});
      }
      if (pathname === '/api/chat/conversations/my') {
        log.push('recent');
        return ok(route, paged(peers.slice(0,3).map(p => ({
          id:100 + p.id, peerId:p.id, peerUsername:p.name, peerAvatar:p.avatar, unread:Number(unread.has(p.id)), courseId:p.courseId,
          lastContent:'Recent ' + p.id, lastMessageAt:'2026-02-03T08:02:00Z'
        }))));
      }
      if (pathname === '/api/chat/messages') {
        const id = searchParams.get('peerId'), course = searchParams.get('courseId');
        assert.equal(req.method(),'GET');
        assert.equal(searchParams.get('page'),'1');
        assert.equal(searchParams.get('size'),'100');
        log.push('GET:' + id + ':' + (course ?? '-'));
        if (holdFailure && id === '41') {
          const saved = holdFailure;
          saved.entered.release();
          await saved.resume.wait;
          return route.fulfill({status:503,json:{message:'old fixture busy'}});
        }
        if (fail > 0) {
          --fail;
          if (failureStatus === 0) return route.abort('failed');
          return route.fulfill({status:failureStatus,json:{message:'fixture busy'}});
        }
        if (primaryEmpty && (round === 'fallback-no-course' ? course === null : course !== null)) return ok(route,paged([]));
        return ok(route, paged([{id:1000 + Number(id),senderId:id,recipientId:'12',
          content:'Msg ' + round + ' ' + id + '/' + (course ?? '-'),createdAt:'2026-02-03T08:02:00Z'}]));
      }
      if (pathname.endsWith('/read') && req.method() === 'PUT') {
        const name = pathname.substring('/api/chat/conversations/'.length).replace('/read','');
        if (/^\d+$/.test(name)) unread.delete(Number(name)-100);
        log.push('PUT:' + name + ':' + (searchParams.get('courseId') ?? '-'));
        return ok(route,{});
      }
      if (pathname === '/api/users/45/profile') {
        log.push('profile');
        if (holdProfile) { await holdProfile.wait; return ok(route,{avatarUrl:image(45)}); }
        return ok(route,{});
      }
      if (pathname === '/api/notifications/stream') return route.fulfill({status:204,body:''});
      if (pathname === '/api/notifications/my') return ok(route,paged([]));
      return ok(route,/unread.*count/i.test(pathname) ? 0 : []);
    });
    const dialog = page.getByRole('dialog');
    const button = name => page.getByRole('button', {name, exact:true});
    const row = name => dialog.locator('.chatlist-surface').getByText(name, {exact:true}).locator('xpath=ancestor::button[1]');
    const settle = async () => {
      await page.waitForFunction(() => !window.__chat.loadingLists);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    };
    const start = async (label,name) => {
      round = label;
      await row(name).waitFor();
      log.length = 0;
      await row(name).click();
    };
    const check = async (name,id,course) => {
      await dialog.locator('.border-b').getByText(name,{exact:true}).waitFor();
      await dialog.getByText('Msg ' + round + ' ' + id + '/' + course,{exact:true}).waitFor();
      await settle();
      assert.equal(await dialog.locator('.glass-bubble-peer').count(),1);
      const unreadNow = await page.evaluate(() => window.__chat.totalUnread);
      console.log(round,log.join(' '), 'unread', unreadNow);
      assert.equal(unreadNow, unread.size);
      assert.deepEqual(errors, []);
      if (round === 'direct') {
        assert.ok(match('GET:').length >= 1 && match('GET:').every(x => x === 'GET:43:25'));
        assert.ok(match('PUT:').length >= 1 && match('PUT:').every(x => x === 'PUT:143:-'));
        return; // Opening a closed drawer has separate list and peer triggers; not changed here.
      }
      const single = ['reselect','course-only','direct-open','retry','retry-network','manual-retry','after-400','after-both','after-slow'];
      const loads = before && !single.includes(round) ? 2 : 1;
      const expected = [];
      const primary = round === 'fallback' ? '25' : round === 'fallback-no-course' ? '-' : course;
      for (let i = 0; i < loads; ++i) {
        expected.push('GET:' + id + ':' + primary);
        if (primary !== course || round === 'retry' || round === 'retry-network') expected.push('GET:' + id + ':' + course);
      }
      assert.deepEqual(match('GET:').sort(),expected.sort());
      for (const label of ['recent','courses','roster25','roster26']) assert.equal(count(label),loads,label);
      if (id <= 43) assert.deepEqual(match('PUT:'),Array(2*loads).fill('PUT:' + (100 + id) + ':-'));
      else {
        assert.equal(count('PUT:peer/' + id + ':25'),loads);
        assert.equal(count('PUT:peer/' + id + ':-'),loads);
        assert.equal(match('PUT:').length,2*loads);
      }
    };
    await page.goto(origin + '/student/courses',{waitUntil:'domcontentloaded'});
    await page.locator('nav .glass-badge').filter({hasText:/^3$/}).first().waitFor();
    await until(() => log.includes('roster26'), 'initial lists');
    await settle();
    log.length = 0;
    await button('聊天').click();
    await dialog.waitFor();
    await until(() => log.includes('roster26'), 'open lists');
    await settle();
    await start('recent','Alfa');
    await check('Alfa',41,'25');
    await start('reselect','Alfa');
    await check('Alfa',41,'25');
    await start('no-course','Bravo');
    await check('Bravo',42,'-');
    primaryEmpty = true;
    await start('fallback','Charlie');
    await check('Charlie',43,'-');
    await start('fallback-no-course','Bravo');
    await check('Bravo',42,'0');
    primaryEmpty = false;
    await button('联系人').click();
    await start('contact','Alfa');
    await check('Alfa',41,'25');
    await start('course-only','Alfa26');
    await check('Alfa26',41,'26');
    await start('no-conversation','Delta');
    await check('Delta',44,'25');
    holdProfile = gate();
    await start('slow-avatar','Echo');
    await until(() => log.includes('profile') && log.includes('GET:45:25'), 'history before avatar resolves');
    console.log('held', log.join(' '));
    holdProfile.release();
    await check('Echo',45,'25');
    await button('最近').click();
    fail=1;
    await start('retry','Alfa');
    await check('Alfa',41,'25');
    assert.equal(fail,0);
    failureStatus = 0;
    fail = 1;
    await start('retry-network','Bravo');
    await check('Bravo',42,'-');
    assert.equal(fail,0);
    if (!before) {
      // A same-peer retry, a client error and two unavailable responses must not loop.
      const failure = async (label,name,code,n) => {
        failureStatus = code;
        fail = n;
        await start(label,name);
        await until(() => !fail, 'intentional failures');
        await dialog.locator('.theme-spinner').waitFor({state:'hidden'});
        await settle();
        assert.equal(match('GET:').length,n);
        assert.equal(match('PUT:').length,0);
        assert.equal(count('recent'),0);
        assert.equal(await dialog.locator('.glass-bubble-peer').count(),0);
        console.log(label,log.join(' '),'spinner cleared');
      };
      await failure('failed-reselect','Bravo',503,1);
      await start('manual-retry','Bravo');
      await check('Bravo',42,'-');
      await failure('bad-request','Charlie',400,1);
      await start('after-400','Charlie');
      await check('Charlie',43,'25');
      await failure('both-failed','Alfa',503,2);
      await start('after-both','Alfa');
      await check('Alfa',41,'25');
      await start('other','Bravo');
      await check('Bravo',42,'-');
      // An ordinary late 503 for Alfa must not re-request after moving to another peer.
      holdFailure = {entered:gate(),resume:gate()};
      await start('held','Alfa');
      await until(() => count('GET:41:25') === 1, 'held old history');
      await start('after-slow','Charlie');
      await check('Charlie',43,'25');
      const done = page.waitForResponse(r => r.status() === 503 && new URL(r.url()).pathname === '/api/chat/messages');
      holdFailure.resume.release();
      await done;
      await settle();
      assert.deepEqual(match('GET:'),['GET:43:25']);
      await dialog.getByText('Msg after-slow 43/25',{exact:true}).waitFor();
      console.log('PASS late 503 skipped after a new pick');
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    round='direct';
    log.length=0;
    await page.evaluate(src => window.__chat.openChat(43, 'Charlie', 25, src), image(43));
    await check('Charlie',43,'25');
    round='direct-open';
    log.length=0;
    await page.evaluate(src => window.__chat.openChat(42, 'Bravo', null, src), image(42));
    await check('Bravo',42,'-');
    console.log(before ? 'Baseline reproduced' : 'Candidate passed');
  } catch (e) {
    console.error('FAIL', {round,log,errors}, await page.locator('body').innerText());
    throw e;
  } finally { holdProfile?.release(); holdFailure?.resume.release(); await browser.close(); }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
