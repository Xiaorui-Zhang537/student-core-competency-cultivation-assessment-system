// Positive browser regression against a built SPA with only loopback fixtures.
// In a disposable dir install playwright@1.65.2 and @sparticuz/chromium@158.0.1,
// copy this script there and run: node dashboard-submission-browser.cjs /path/to/frontend/dist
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
const rows = [[501, 'Fixture unsubmitted'], [502, 'Fixture graded'], [502, 'Fixture graded'],
  [503, 'Fixture draft with content'], [504, 'Fixture empty draft']];
const statuses = new Map([[501, null], [502, { status: 'GRADED' }],
  [503, { status: 'draft', content: 'Fixture content' }],
  [504, { status: 'draft', content: '', fileIds: [] }]]);
const counts = new Map();
let dashboardCalls = 0, hold = false, held = [];
const resp = (response, data) => {
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ code: 200, message: 'ok', data }));
};
async function until(fn, result) {
  for (let i = 0; i < 500; i++) {
    if (fn()) return;
    await pause(50);
  }
  assert.fail(result + ' ' + JSON.stringify([...counts]));
}
async function serve(request, response) {
  const { pathname } = new URL(request.url, 'http://127.0.0.1');
  if (pathname.startsWith('/api/')) {
    if (pathname === '/api/auth/login') {
      request.resume();
      return resp(response, { user: profile, accessToken: 'fixture-token', refreshToken: 'fixture-refresh' });
    }
    if (pathname === '/api/users/profile') return resp(response, profile);
    if (pathname === '/api/students/dashboard') {
      dashboardCalls++;
      const dueDate = new Date(Date.now() + 36 * 3600 * 1000).toISOString();
      return resp(response, {
        stats: { activeCourses: 1, pendingAssignments: 4, overallProgress: 30 },
        recentCourses: [{ id: 7, title: 'Fixture course', teacherName: 'Fixture teacher', progress: 30 }],
        pendingAssignments: rows.map(([id, title]) => ({ id, title, courseTitle: 'Fixture course', dueDate })),
        recentGrades: [], recentNotifications: [],
      });
    }
    const match = pathname.match(/^\/api\/assignments\/(\d+)\/submission$/);
    if (match && statuses.has(Number(match[1]))) {
      const id = Number(match[1]);
      counts.set(id, (counts.get(id) || 0) + 1);
      if (hold) {
        held.push(() => resp(response, statuses.get(id)));
        return;
      }
      return resp(response, statuses.get(id));
    }
    if (/unread.*count/i.test(pathname)) return resp(response, 0);
    return resp(response, []);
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
    const expectedOld = process.argv.includes('--legacy');
    const wireAttempts = [];
    page.on('request', request => {
      if (/^\/api\/assignments\/\d+\/submission$/.test(new URL(request.url()).pathname)) {
        wireAttempts.push(request.url());
      }
    });
    const checkCards = async () => {
      await page.locator('h4').getByText('Fixture unsubmitted', { exact: true }).waitFor();
      await page.locator('h4').getByText('Fixture empty draft', { exact: true }).waitFor();
      await page.locator('h4').getByText('Fixture graded', { exact: true }).first().waitFor({ state: 'hidden' });
      await page.locator('h4').getByText('Fixture draft with content', { exact: true }).waitFor({ state: 'hidden' });
    };
    await until(() => counts.size === 4, 'initial submission checks');
    await checkCards();
    const first = [...counts.values()].reduce((a, b) => a + b, 0);
    assert.equal(first, expectedOld ? 5 : 4);
    assert.equal(counts.get(502), expectedOld ? 2 : 1);
    await page.getByRole('button', { name: /^(课程|我的课程|Courses|My Courses)$/i }).first().click();
    await page.waitForURL('**/student/courses');
    counts.clear();
    wireAttempts.length = 0;
    hold = true;
    await page.getByRole('button', { name: /^(工作台|仪表盘|Dashboard)$/i }).first().click();
    await page.waitForURL('**/student/dashboard');
    await until(() => dashboardCalls >= 2 && counts.size === 4, 'cached and fresh dashboard snapshots');
    // Allow Vue to apply the fresh snapshot with the first submission lookups still held.
    if (expectedOld) await until(() => wireAttempts.length === 10, 'legacy duplicate reads on re-entry');
    else await pause(250);
    const repeat = wireAttempts.length;
    hold = false;
    for (const release of held) release();
    held = [];
    assert.equal(repeat, expectedOld ? 10 : 4);
    await until(() => [...counts.values()].reduce((a, b) => a + b, 0) === repeat, 'fixture received all submission lookups');
    await checkCards();
    console.log('PASS built student dashboard: initial=' + first + ', re-entry=' + repeat +
        ', displayed null, empty draft, filled draft, and graded fixture behavior unchanged');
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
