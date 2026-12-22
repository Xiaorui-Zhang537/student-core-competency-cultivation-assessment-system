// Positive browser regression against a built SPA with only loopback fixtures.
// In a disposable dir install playwright@1.65.2 and @sparticuz/chromium@158.0.1,
// copy this script there and run: node notification-session-browser.cjs /path/to/frontend/dist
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
const status = { login: 0, logout: 0, dashboardLoads: 0, stream: 0, streamsWhileSignedOut: 0, active: new Set() };

async function until(predicate, description, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await pause(30);
  }
  throw new Error('Timed out: ' + description + ' (open=' + status.active.size + ', requests=' + status.stream + ')');
}

function reply(response, data) {
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ code: 200, message: 'ok', data }));
}

async function serve(request, response) {
  const { pathname } = new URL(request.url, 'http://127.0.0.1');
  if (pathname.startsWith('/api/')) {
    if (pathname === '/api/notifications/stream') {
      status.stream += 1;
      if (status.logout > 0 && status.logout === status.login) status.streamsWhileSignedOut += 1;
      status.active.add(response);
      response.on('close', () => status.active.delete(response));
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      response.write('event:connected\ndata:ok\n\n');
      return;
    }
    if (pathname === '/api/auth/login') {
      request.resume();
      status.login += 1;
      return reply(response, { user: profile, accessToken: 'synthetic-only-' + status.login, refreshToken: 'fixture-refresh' });
    }
    if (pathname === '/api/auth/logout') {
      request.resume();
      status.logout += 1;
      return reply(response, null);
    }
    if (pathname === '/api/users/profile') return reply(response, profile);
    if (/unread.*count/i.test(pathname)) return reply(response, 0);
    return reply(response, []);
  }
  if (pathname === '/student/dashboard') status.dashboardLoads += 1;
  const candidate = path.resolve(dist, '.' + pathname);
  if (!candidate.startsWith(dist + path.sep) && candidate !== dist) {
    response.writeHead(404).end();
    return;
  }
  const extension = path.extname(candidate);
  const file = extension ? candidate : path.join(dist, 'index.html');
  try {
    const bytes = await fs.readFile(file);
    response.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    response.end(bytes);
  } catch {
    response.writeHead(404).end();
  }
}

async function logIn(page, attempt) {
  await page.locator('input#username').fill('fixture student', { timeout: 15000 });
  await page.locator('input#password').fill('disposable fixture password');
  // Realtime streams from the pre-reload document aren't the authenticated session under test.
  const [dashboardDocument] = await Promise.all([
    page.waitForResponse(response => response.request().isNavigationRequest() &&
      new URL(response.url()).pathname === '/student/dashboard' && response.ok()),
    page.locator('form button[type=submit]').click(),
  ]);
  await dashboardDocument.finished();
  await page.waitForLoadState('domcontentloaded');
  await until(
    () => status.login === attempt && status.dashboardLoads >= attempt && status.active.size === 2,
    'notification and chat streams open after sign-in ' + attempt,
    25000,
  );
}

async function openAccountMenu(page) {
  await page.getByRole('button', { name: /^(我|Me)$/ }).click();
  await page.getByRole('button', { name: /退出登录|Log out|Sign out/i }).waitFor();
}

async function logOut(page, attempt, menuIsOpen = false) {
  if (!menuIsOpen) await openAccountMenu(page);
  await page.getByRole('button', { name: /退出登录|Log out|Sign out/i }).click();
  await page.waitForURL('**/auth/login', { timeout: 12000 });
  await until(() => status.logout === attempt && status.active.size === 0, 'both real-time streams close on logout');
  assert.equal(await page.evaluate(() => localStorage.getItem('token')), null);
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
    await logIn(page, 1);
    const initial = status.stream;
    await logOut(page, 1);
    await pause(3500);
    assert.equal(status.streamsWhileSignedOut, 0, 'normal sign-out does not reopen a stream');

    await logIn(page, 2);
    assert.ok(status.stream > initial, 'normal re-login creates a new notification connection');
    await openAccountMenu(page);
    const finished = page.waitForEvent('requestfinished', { predicate: request =>
      new URL(request.url()).pathname === '/api/notifications/stream' });
    for (const response of status.active) response.end();
    await finished;
    await logOut(page, 2, true);
    await pause(3500);
    assert.equal(status.streamsWhileSignedOut, 0, 'no notification reconnect after sign-out');
    assert.equal(status.active.size, 0);
    console.log('PASS built SPA: login opens both streams; logout closes them; re-login reconnects; no reconnect after stream interruption followed by logout');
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
