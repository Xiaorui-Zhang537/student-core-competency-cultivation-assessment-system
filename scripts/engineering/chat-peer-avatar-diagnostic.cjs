// node chat-peer-avatar-diagnostic.cjs <dist> [--before]
// Playwright 1.65.2 + @sparticuz/chromium 158.0.1 or CHROMIUM_EXECUTABLE.
// Real drawer clicks first; then check both store action boundaries in the same local build.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const dist = path.resolve(process.argv[2]);
const before = process.argv.includes('--before');
const origin = 'http://127.0.0.1:39838';
const image = id => origin + '/avatar-' + id + '.png';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const paged = items => ({items, total: items.length, page: 1, size: 12, totalPages: 1});
const ok = (route, data) => route.fulfill({json: {code: 200, data}});
const peers = [
  {id:41, name:'Alfa'}, {id:42, name:'Bravo'}, {id:43, name:'Charlie', avatar:image(43)},
  {id:44, name:'Delta', avatar:image(44)}, {id:45, name:'Echo'}
];

async function main() {
  const executablePath = process.env.CHROMIUM_EXECUTABLE;
  const binary = !executablePath && (await import(require.resolve('@sparticuz/chromium'))).default;
  const browser = await chromium.launch(executablePath ? {executablePath, headless:true} :
    {executablePath: await binary.executablePath(), args: binary.args, headless:true});
  try {
    const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1440,height:1050}});
    page.setDefaultTimeout(25000);
    const errors = [], reads = [], messages = [], profiles = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(host => {
      if (location.origin === host) {
        localStorage.setItem('token', 'synthetic-only');
        localStorage.setItem('locale', 'zh-CN');
      }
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
        return ok(route, paged(searchParams.get('size') === '1000' ? [{id:25, title:'Course 25'}] : []));
      }
      if (pathname === '/api/students/courses/25/participants') return ok(route, {classmates:peers});
      if (pathname === '/api/chat/conversations/my') {
        return ok(route, paged(peers.slice(0,3).map(p => ({
          id:100 + p.id, peerId:p.id, peerUsername:p.name, peerAvatar:p.avatar, unread:1,
          lastContent:'Recent ' + p.id, lastMessageAt:'2026-02-03T08:02:00Z'
        }))));
      }
      if (pathname === '/api/chat/messages') {
        const id = searchParams.get('peerId');
        messages.push(id);
        return ok(route, paged([{id:1000 + Number(id), senderId:id, recipientId:'12', content:'Message from ' + id, createdAt:'2026-02-03T08:02:00Z'}]));
      }
      if (pathname.endsWith('/read') && req.method() === 'PUT') { reads.push(pathname); return ok(route, {}); }
      const profile = pathname.match(/^\/api\/users\/(\d+)\/profile$/);
      if (profile) {
        profiles.push(profile[1]);
        return ok(route, profile[1] === '42' ? {avatarUrl:image(42)} : {});
      }
      if (pathname === '/api/notifications/stream') return route.fulfill({status:204,body:''});
      if (pathname === '/api/notifications/my') return ok(route, paged([]));
      return ok(route, /unread.*count/i.test(pathname) ? 0 : []);
    });
    const dialog = page.getByRole('dialog');
    const button = name => page.getByRole('button', {name, exact:true});
    const row = name => dialog.locator('.chatlist-surface').getByText(name, {exact:true}).locator('xpath=ancestor::button[1]');
    const header = name => dialog.locator('.border-b').filter({has:page.getByText(name, {exact:true})});
    const bubble = id => dialog.getByText('Message from ' + id, {exact:true}).locator('xpath=ancestor::div[contains(@class,"items-end") and contains(@class,"group")][1]');
    const activeAvatar = async (id, name, src, checkRow = true) => {
      await header(name).waitFor();
      await bubble(id).waitFor();
      const slots = [header(name), bubble(id)];
      if (checkRow) {
        await row(name).waitFor();
        slots.unshift(row(name));
      }
      for (const slot of slots) {
        if (src) await slot.locator('img[src="' + src + '"]').waitFor();
        // Check a real avatar wrapper exists even when no image is expected.
        await slot.locator('.rounded-full.overflow-hidden').first().waitFor();
        assert.deepEqual(await slot.locator('img').evaluateAll(imgs => imgs.map(img => img.src)), src ? [src] : []);
      }
    };
    const choose = async (id, name, src) => {
      const sent = messages.length;
      await row(name).click();
      await activeAvatar(id, name, src);
      const recipients = messages.slice(sent);
      assert.ok(recipients.length > 0 && recipients.every(x => x === String(id)));
    };
    try {
      await page.goto(origin + '/student/courses', {waitUntil:'domcontentloaded'});
      await page.locator('nav .glass-badge').filter({hasText:/^3$/}).first().waitFor();
      await button('聊天').click();
      await dialog.waitFor();
      await row('Bravo').locator('img[src="' + image(42) + '"]').waitFor();
      await choose(43, 'Charlie', image(43));
      await choose(41, 'Alfa', before ? image(43) : null);
      console.log('PASS recent: 43 → 41, row/header/message', before ? 'old wrong 43' : 'no stale image');
      await choose(42, 'Bravo', image(42));
      await button('联系人').click();
      await choose(44, 'Delta', image(44));
      await choose(45, 'Echo', before ? image(44) : null);
      console.log('PASS profile fallback, contacts: 44 → 45', before ? 'old wrong 44' : 'no stale image');
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      const result = await page.evaluate(([a, b]) => {
        const chat = window.__chat;
        const snapshots = [];
        function save() { snapshots.push([chat.peerId, chat.peerName, chat.courseId, chat.peerAvatar, chat.isOpen]); }
        save();
        chat.openChat(61, 'First', 25, a); save();
        chat.openChat(); save();
        chat.setPeer('61', 'First again', 26); save();
        chat.openChat(61, 'First', 27, b); save();
        chat.openChat('61', 'First', null, ''); save();
        chat.openChat(62, 'Second', 27); save();
        chat.closeChat(); save();
        chat.openChat(); save();
        chat.setPeer('64', 'Fourth', 26, b); save();
        chat.setPeer(64, 'Fourth', 27, null); save();
        chat.setPeer(65, 'Fifth', null, ''); save();
        chat.closeChat();
        return snapshots;
      }, [image(61), image(64)]);
      const blank = [null,null,null,null,false];
      assert.deepEqual(result, [
        blank, [61,'First',25,image(61),true], [61,'First',25,image(61),true],
        ['61','First again',26,image(61),true], [61,'First',27,image(64),true],
        ['61','First',null,image(64),true], [62,'Second',27,before ? image(64) : null,true],
        blank, [null,null,null,null,true], ['64','Fourth',26,image(64),true],
        [64,'Fourth',27,image(64),true], [65,'Fifth',null,before ? image(64) : null,true]
      ]);
      console.log('PASS action boundaries: openChat and setPeer, cross-course ID types, override, empty, no peer and close');
      await page.evaluate(src => window.__chat.openChat(71, 'Direct A', 25, src), image(71));
      await activeAvatar(71, 'Direct A', image(71), false);
      await page.evaluate(() => window.__chat.openChat(72, 'Direct B', 25));
      await activeAvatar(72, 'Direct B', before ? image(71) : null, false);
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(errors, []);
      console.log('PASS openChat direct: 71 → 72; observed messages', JSON.stringify(messages), 'read PUTs', reads.length);
    } catch (e) {
      console.error('FAIL', {messages, reads, profiles, errors}, await page.locator('body').innerText());
      throw e;
    }
  } finally { await browser.close(); }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
