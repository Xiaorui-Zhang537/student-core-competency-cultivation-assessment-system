// Exact production bundle; all requests are answered from local files or synthetic fixtures.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const dist = path.resolve(process.argv[2]);
const before = process.argv.includes('--before');
const logout = process.argv.includes('--logout');
const origin = 'http://127.0.0.1:39832';
const actor = { id: '12', username: 'FixtureStudent', role: 'STUDENT' };
function gate() {
  let release;
  return { wait: new Promise(resolve => { release = resolve; }), release };
}
const slow = gate(), changed = gate(), leaving = gate();
const requests = [];
let enrolled = false;
const files = {
  'slow-cover': [16, slow], 'fallback-cover': [20], 'broken-cover': [0],
  'stale-cover': [24, changed], 'new-cover': [22], 'leaving-cover': [26, leaving],
};
const sizeByName = /\/files\/([^/]+)\/(preview|download)$/;
const courseRows = () => [
  ['71', 'Slow Cover', 'slow-cover'],
  ['72', 'Fallback Cover', 'fallback-cover'],
  ['73', 'Broken Cover', 'broken-cover'],
  ['74', 'Direct Cover', origin + '/direct.png'],
  ['75', 'No Cover', ''],
  ['76', 'Changed Cover', enrolled ? 'new-cover' : 'stale-cover'],
  ['77', 'Leaving Cover', 'leaving-cover'],
  ...(enrolled ? [['79', 'Added Course', '']] : []),
].map(([id, title, coverImage]) => ({
  id, title, coverImage, description: 'Synthetic course', teacherName: 'Fixture Teacher', category: 'Test', progress: 20,
}));
const wrap = (route, data) => route.fulfill({ status: 200, json: { code: 200, data } });
const paged = items => ({ items, page: 1, size: 12, total: items.length, totalPages: 1 });
const cover = (route, width) => route.fulfill({
  contentType: 'image/svg+xml',
  body: '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="10"><rect width="100%" height="100%" fill="blue"/></svg>',
});
async function mock(route) {
  const req = route.request(), { origin: host, pathname } = new URL(req.url());
  if (host !== origin) return route.abort();
  if (pathname === '/direct.png') return cover(route, 18);
  if (!pathname.startsWith('/api/')) {
    const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html');
    if (!file.startsWith(dist + path.sep)) return route.abort();
    return route.fulfill({ path: file }).catch(() => route.abort());
  }
  const file = pathname.match(sizeByName);
  if (file) {
    const [, id, type] = file;
    requests.push([id, type]);
    const [width, hold] = files[id] || [0];
    if (hold && type === 'preview') await hold.wait;
    try {
      if (!width || (type === 'preview' && ['fallback-cover', 'stale-cover', 'leaving-cover'].includes(id))) {
        return await route.fulfill({ status: 415, body: '' });
      }
      return await cover(route, width);
    } catch { /* canceled by route or cover replacement */ }
  }
  if (pathname === '/api/users/profile') return wrap(route, actor);
  if (pathname === '/api/students/my-courses/paged') return wrap(route, paged(courseRows()));
  if (pathname === '/api/courses') return wrap(route, paged([{ id: '79', title: 'Added Course', coverImage: 'store-only-cover', teacherId: '3' }]));
  if (pathname === '/api/courses/79/enroll') {
    assert.equal(req.method(), 'POST');
    enrolled = true;
    return wrap(route, {});
  }
  if (pathname === '/api/students/dashboard') return wrap(route, { recentCourses: [{ id: '71', title: 'Dash Course' }] });
  if (pathname === '/api/auth/logout') return wrap(route, {});
  return wrap(route, /unread.*count/i.test(pathname) ? 0 : []);
}
const count = (key, type) => requests.filter(([id, action]) => id === key && action === type).length;

async function main() {
  const binaryPath = process.env.CHROMIUM_EXECUTABLE;
  const binary = !binaryPath && (await import(require.resolve('@sparticuz/chromium'))).default;
  const browser = await chromium.launch(binaryPath ? { executablePath: binaryPath, headless: true } :
    { executablePath: await binary.executablePath(), args: binary.args, headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 1050 } });
    page.setDefaultTimeout(24000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', mock);
    await page.addInitScript(() => {
      localStorage.setItem('locale', 'zh-CN');
      localStorage.setItem('token', 'fixture-token');
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
      const active = new Set(), stats = { created: 0, revoked: 0 };
      URL.createObjectURL = blob => {
        const url = create(blob);
        if (blob instanceof Blob && blob.type.startsWith('image/')) {
          active.add(url);
          stats.created++;
        }
        return url;
      };
      URL.revokeObjectURL = url => {
        if (active.delete(url)) stats.revoked++;
        return revoke(url);
      };
      window.fixtureCovers = () => ({ ...stats, active: active.size });
    });
    const heading = title => page.getByRole('heading', { name: title, exact: true });
    const search = page.getByPlaceholder('搜索我的课程...', { exact: true });
    const requestFor = (id, type) => req => new URL(req.url()).pathname === '/api/files/' + id + '/' + type;
    const widths = async (alt, width) => page.waitForFunction(
      ({ alt, width }) => Array.from(document.images).some(img => img.alt === alt && img.naturalWidth === width), { alt, width });
    const stats = () => page.evaluate(() => window.fixtureCovers());
    const slowRequest = page.waitForRequest(requestFor('slow-cover', 'preview'));
    const oldRequest = page.waitForRequest(requestFor('stale-cover', 'preview'));
    const leaveRequest = page.waitForRequest(requestFor('leaving-cover', 'preview'));
    await page.goto(origin + '/student/courses', { waitUntil: 'domcontentloaded' });
    await Promise.all([slowRequest, oldRequest, leaveRequest]);
    await heading('Broken Cover').waitFor();
    await widths('Direct Cover', 18);
    await widths('Fallback Cover', 20);
    for (let i = 0; i < 2; i++) {
      await search.fill('Slow Cover');
      await heading('Direct Cover').waitFor({ state: 'hidden' });
      await search.fill('');
      await heading('Direct Cover').waitFor();
    }
    const held = count('slow-cover', 'preview');
    console.log('slow preview while search redraws', held);
    if (before) assert.ok(held >= 3);
    else assert.equal(held, 1);
    slow.release();
    await widths('Slow Cover', 16);
    await page.waitForFunction(() => window.fixtureCovers().created >= 2);
    await heading('No Cover').waitFor();
    assert.equal(await page.locator('img[alt="No Cover"],img[alt="Broken Cover"]').count(), 0);
    assert.ok(count('broken-cover', 'preview') >= 1 && count('broken-cover', 'download') >= 1);
    if (!before) assert.deepEqual([count('fallback-cover', 'preview'), count('fallback-cover', 'download'), count('broken-cover', 'preview'), count('broken-cover', 'download')], [1, 1, 1, 1]);

    // A normal enrollment refreshes the current student's course list while an old cover is in flight.
    await page.getByRole('button', { name: '浏览课程', exact: true }).click();
    await page.getByRole('button', { name: '加入课程', exact: true }).click();
    await heading('Added Course').first().waitFor();
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await widths('Changed Cover', 22);
    const latest = await page.locator('img[alt="Changed Cover"]').getAttribute('src');
    const oldDownload = before ? page.waitForResponse(res => requestFor('stale-cover', 'download')(res.request())) : null;
    changed.release();
    if (oldDownload) await oldDownload;
    await page.waitForTimeout(300);
    await widths('Changed Cover', 22);
    assert.equal(await page.locator('img[alt="Changed Cover"]').getAttribute('src'), latest);
    assert.equal(count('store-only-cover', 'preview'), 0);
    console.log('changed file', JSON.stringify({ oldDownload: count('stale-cover', 'download'), newPreview: count('new-cover', 'preview'), ...await stats() }));
    if (!before) assert.deepEqual([count('stale-cover', 'download'), count('new-cover', 'preview')], [0, 1]);

    // The document remains mounted after the course route changes or the student signs out.
    if (logout) {
      await page.getByRole('button', { name: '我', exact: true }).click();
      await page.getByRole('button', { name: '退出登录', exact: true }).click();
      await page.waitForURL(url => url.pathname === '/auth/login');
      assert.equal(await page.evaluate(() => localStorage.getItem('token')), null);
    } else {
      await page.getByRole('button', { name: '工作台', exact: true }).click();
      await page.waitForURL(url => url.pathname === '/student/dashboard');
    }
    await heading('Slow Cover').waitFor({ state: 'hidden' });
    const away = await stats();
    const awayDownload = before ? page.waitForResponse(res => requestFor('leaving-cover', 'download')(res.request())) : null;
    leaving.release();
    if (awayDownload) await awayDownload;
    await page.waitForTimeout(300);
    const final = await stats();
    console.log('leaving', JSON.stringify({ away, final, afterLeaveDownload: count('leaving-cover', 'download'), requests }));
    if (before) assert.ok(away.active > 0 && final.active > away.active);
    else {
      assert.deepEqual(away, { created: 3, revoked: 3, active: 0 });
      assert.deepEqual(final, away);
      assert.equal(count('leaving-cover', 'download'), 0);
    }
    assert.deepEqual(errors, []);
    console.log('PASS student course cover lifecycle');
  } finally {
    slow.release();
    changed.release();
    leaving.release();
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
