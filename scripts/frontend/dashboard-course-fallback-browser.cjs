// Positive browser regression against a built SPA with only loopback fixtures.
// In a disposable dir install playwright@1.65.2 and @sparticuz/chromium@158.0.1,
// copy this script there and run: node dashboard-course-fallback-browser.cjs /path/to/frontend/dist
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.argv[2] ?? 'frontend/dist');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const MIME = {
  '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
};
const profile = { id: '2002', username: 'fixture student', nickname: 'Fixture Student', role: 'STUDENT' };
const course = title => ({ id: 7, title, teacherName: 'Fixture teacher', progress: 30 });
let stage = 'empty', heldFallback, heldOverview;
const overviewReads = [], fallbackReads = [];

function reply(response, data, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ code: status, message: status === 200 ? 'ok' : 'Fixture temporary error', data }));
}
const overview = (recentCourses = [], progress = 10) => ({
  stats: { activeCourses: 0, averageScore: 0, overallProgress: progress },
  recentCourses, pendingAssignments: [], recentNotifications: [], recentGrades: [],
});
async function until(fn, description) {
  for (let i = 0; i < 500; i++) {
    if (fn()) return;
    await pause(50);
  }
  assert.fail(description + ' (overview=' + overviewReads + ', fallback=' + fallbackReads + ')');
}
async function serve(request, response) {
  const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1');
  if (pathname.startsWith('/api/')) {
    if (pathname === '/api/auth/login') {
      request.resume();
      return reply(response, { user: profile, accessToken: 'fixture-token', refreshToken: 'fixture-refresh' });
    }
    if (pathname === '/api/users/profile') return reply(response, profile);
    if (pathname === '/api/students/dashboard') {
      overviewReads.push(stage);
      if (stage === 'old-overview') {
        heldOverview = () => reply(response, overview([], 13));
        return;
      }
      if (stage === 'latest') return reply(response, overview([course('Current course')], 88));
      if (stage === 'after-overview') return reply(response, overview([course('After late overview')], 92));
      return reply(response, overview());
    }
    if (pathname === '/api/students/my-courses/paged') {
      if (searchParams.get('size') !== '5') return reply(response, { items: [] });
      fallbackReads.push(stage);
      if (stage === 'hold-fallback') {
        heldFallback = () => reply(response, { items: [course('Stale cached course')] });
        return;
      }
      if (stage === 'recovery') return reply(response, { items: [course('Recovered course')] });
      if (stage === 'fallback') return reply(response, { items: [course('Compatible fallback course')] });
      if (stage === 'failure') return reply(response, null, 503);
      if (stage === 'after-overview') return reply(response, { items: [course('Stale original overview')] });
      return reply(response, { items: [] });
    }
    if (/unread.*count/i.test(pathname)) return reply(response, 0);
    return reply(response, []);
  }
  const candidate = path.resolve(dist, '.' + pathname);
  if (!candidate.startsWith(dist + path.sep) && candidate !== dist) {
    response.writeHead(404).end();
    return;
  }
  const file = path.extname(candidate) ? candidate : path.join(dist, 'index.html');
  try {
    const bytes = await fs.readFile(file);
    response.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    response.end(bytes);
  } catch {
    response.writeHead(404).end();
  }
}

async function main() {
  await fs.access(path.join(dist, 'index.html'));
  const server = http.createServer((req, res) => { void serve(req, res).catch(() => res.destroy()); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    const { default: binary } = await import('@sparticuz/chromium');
    browser = await chromium.launch({ args: binary.args, executablePath: await binary.executablePath(), headless: true });
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1420, height: 960 } });
    page.setDefaultTimeout(30000);
    await page.addInitScript(() => localStorage.setItem('locale', 'zh-CN'));
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin + '/auth/login', { waitUntil: 'domcontentloaded' });
    await page.locator('input#username').fill('fixture student');
    await page.locator('input#password').fill('disposable fixture password');
    const [dashboardDocument] = await Promise.all([
      page.waitForResponse(r => r.request().isNavigationRequest() &&
        new URL(r.url()).pathname === '/student/dashboard' && r.ok()),
      page.locator('form button[type=submit]').click(),
    ]);
    await dashboardDocument.finished();
    await page.waitForLoadState('domcontentloaded');
    const legacy = process.argv.includes('--legacy');
    const heading = title => page.locator('h4').getByText(title, { exact: true });
    const waitCourse = title => heading(title).waitFor();
    const noCourses = () => page.getByText(/^(暂无课程|您还没有加入任何课程。|You haven't joined any course yet|No (active )?courses)\.?$/i).first().waitFor();
    const isFallback = response => {
      const url = new URL(response.url());
      return url.pathname === '/api/students/my-courses/paged' && url.searchParams.get('size') === '5';
    };
    async function enter(next) {
      await page.getByRole('button', { name: /^(课程|我的课程|Courses|My Courses)$/i }).first().click();
      await page.waitForURL('**/student/courses');
      stage = next;
      await page.getByRole('button', { name: /^(工作台|仪表盘|Dashboard)$/i }).first().click();
      await page.waitForURL('**/student/dashboard');
      await until(() => overviewReads.includes(next), 'fresh dashboard stage ' + next);
    }

    await until(() => fallbackReads.includes('empty'), 'empty recent courses use existing fallback');
    await noCourses();
    await enter('fallback');
    await waitCourse('Compatible fallback course');
    assert.equal(fallbackReads.filter(s => s === 'fallback').length, 1, 'normal compatibility fallback');

    await enter('hold-fallback');
    await until(() => !!heldFallback, 'previous dashboard fallback is in flight');
    await enter('latest');
    await waitCourse('Current course');
    assert.equal(fallbackReads.includes('latest'), false, 'new summary already has courses');
    const released = page.waitForResponse(isFallback);
    heldFallback();
    await (await released).finished();
    if (legacy) {
      await waitCourse('Stale cached course');
    } else {
      await pause(120);
      assert.equal(await heading('Current course').count(), 1);
      assert.equal(await heading('Stale cached course').count(), 0);
    }

    const failedNormal = page.waitForResponse(r => isFallback(r) && r.status() === 503);
    await enter('failure');
    await failedNormal;
    await noCourses();
    await enter('recovery');
    await waitCourse('Recovered course');

    await enter('old-overview');
    await until(() => !!heldOverview, 'previous overview is still in flight');
    await enter('after-overview');
    await waitCourse('After late overview');
    const late = page.waitForResponse(r => new URL(r.url()).pathname === '/api/students/dashboard');
    heldOverview();
    await (await late).finished();
    if (legacy) {
      await waitCourse('Stale original overview');
      assert.equal(fallbackReads.filter(s => s === 'after-overview').length, 1);
    } else {
      await pause(120);
      assert.equal(await heading('After late overview').count(), 1);
      assert.equal(await heading('Stale original overview').count(), 0);
      assert.equal(fallbackReads.includes('after-overview'), false, 'stale overview does not start another request');
    }
    console.log('PASS ' + (legacy ? 'legacy reproduction' : 'candidate regression') +
        ': empty/compatibility/503 recovery, stale fallback and stale overview; real Chromium + synthetic APIs');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
