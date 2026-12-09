// Regression for teacher grading profile reads with an isolated synthetic classroom.
// Install playwright and @sparticuz/chromium; run with the dist directory and optional --legacy.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.argv[2] ?? 'frontend/dist');
const legacy = process.argv.includes('--legacy');
const MIME = {
  '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
};
const profile = { id: '19', username: 'fixture teacher', nickname: 'Fixture Teacher', role: 'TEACHER' };
const cases = [
  { id: 201, label: 'optional fields absent', name: 'Fixture Alice', teacher: { nickname: 'Fixture Alice' }, user: {}, legacy: [2, 2], candidate: [1, 1] },
  { id: 202, label: 'teacher MBTI, public profile unused', name: 'Fixture Blake', teacher: { nickname: 'Fixture Blake', profile: { MBTI: 'ESTJ' } }, mbti: 'ESTJ', legacy: [2, 0], candidate: [1, 0] },
  { id: 203, label: 'public fallback', name: 'Fixture Casey', teacher: { nickname: 'Fixture Casey' }, user: { profile: { mbti: 'ISTJ' } }, mbti: 'ISTJ', legacy: [2, 1], candidate: [1, 1] },
  { id: 204, label: 'normal teacher request retry preserves missing name', teacher: { nickname: 'Not used as name on retry', mbti: 'INTJ' }, failTeacher: true, mbti: 'INTJ', legacy: [2, 0], candidate: [2, 0] },
  { id: 205, label: 'normal public request retry', name: 'Fixture Dylan', teacher: { nickname: 'Fixture Dylan' }, user: { mbti: 'ISFJ' }, failUser: true, mbti: 'ISFJ', legacy: [2, 2], candidate: [1, 2] },
  { id: 206, label: 'ambiguous null response not reused', teacher: null, name: '206', user: {}, legacy: [2, 2], candidate: [2, 1] },
  { id: 207, label: 'already submitted', submissionId: 7107, name: 'Fixture submission name', teacher: { nickname: 'Should not override submission name', avatar: '/fixture-avatar.png', mbti: 'ISFP' }, user: {}, mbti: 'ISFP', avatar: true, legacy: [1, 0], candidate: [1, 0] },
];
let active;
let counts;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xy0kAAAAASUVORK5CYII=', 'base64');
function reply(res, data) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ code: 200, message: 'ok', data }));
}
function failure(res) {
  res.writeHead(503, { 'Content-Type': 'application/json' });
  return res.end(JSON.stringify({ code: 503, message: 'Fixture service unavailable' }));
}
async function serve(req, res) {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  if (pathname.startsWith('/api/')) {
    if (pathname === '/api/auth/login' && req.method === 'POST') {
      req.resume();
      return reply(res, { user: profile, accessToken: 'fixture-token', refreshToken: 'fixture-refresh' });
    }
    if (req.method !== 'GET') return res.writeHead(405).end();
    if (pathname === '/api/users/profile') return reply(res, profile);
    if (pathname === '/api/assignments/71') return reply(res, { id: 71, courseId: 7, courseName: 'Fixture Seminar', title: 'Fixture assignment', maxScore: 100, dueDate: '2090-01-02T00:00:00Z' });
    if (pathname === '/api/submissions/7107') return reply(res, { id: 7107, assignmentId: 71, studentId: 207, studentName: cases.at(-1).name, status: 'submitted' });
    if (pathname === '/api/submissions/7107/grade' || pathname === '/api/ability/teacher/report/latest' || /^\/api\/grades\/student\/\d+\/assignment\/71$/.test(pathname)) return reply(res, null);
    if (pathname === '/api/teachers/students/' + active?.id) {
      if (++counts[0] === 1 && active.failTeacher) return failure(res);
      const avatar = active.avatar ? { avatar: 'http://' + req.headers.host + active.teacher.avatar } : {};
      return reply(res, active.teacher === null ? null : { id: active.id, ...active.teacher, ...avatar });
    }
    if (pathname === '/api/users/' + active?.id + '/profile') {
      if (++counts[1] === 1 && active.failUser) return failure(res);
      return reply(res, { id: active.id, ...active.user });
    }
    if (/unread.*count/i.test(pathname)) return reply(res, 0);
    return reply(res, []);
  }
  if (pathname === '/fixture-avatar.png') return res.writeHead(200, { 'Content-Type': 'image/png' }).end(png);
  const candidate = path.resolve(dist, '.' + pathname);
  if (!candidate.startsWith(dist + path.sep) && candidate !== dist) {
    res.writeHead(404).end();
    return;
  }
  const file = path.extname(candidate) ? candidate : path.join(dist, 'index.html');
  try {
    const bytes = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(bytes);
  } catch {
    res.writeHead(404).end();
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
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => localStorage.setItem('locale', 'zh-CN'));
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const target = c => c.submissionId
      ? '/teacher/assignments/71/submissions/' + c.submissionId + '/grade'
      : '/teacher/assignments/71/students/' + c.id + '/grade';
    active = cases[0];
    counts = [0, 0];
    await page.goto(origin + '/auth/login?redirect=' + encodeURIComponent(target(active)), { waitUntil: 'domcontentloaded' });
    await page.locator('input#username').fill('fixture teacher');
    await page.locator('input#password').fill('disposable fixture password');
    for (const [i, test] of [...cases, cases[0]].entries()) {
      active = test;
      counts = [0, 0];
      const endLoad = page.waitForResponse(r => new URL(r.url()).pathname === '/api/ability/teacher/report/latest');
      if (i === 0) await page.locator('form button[type=submit]').click();
      else await page.goto(origin + target(test), { waitUntil: 'domcontentloaded' });
      await endLoad;
      await page.waitForURL('**' + target(test));
      await page.getByText('Fixture Seminar', { exact: true }).first().waitFor();
      if (test.name) await page.locator('h4').getByText(test.name, { exact: true }).waitFor();
      if (test.mbti) await page.getByText('MBTI · ' + test.mbti, { exact: true }).waitFor();
      else assert.equal(await page.getByText('MBTI ·').count(), 0);
      if (test.avatar) await page.locator('img[src$="/fixture-avatar.png"]').waitFor();
      assert.deepEqual(counts, legacy ? test.legacy : test.candidate, test.label);
      console.log('PASS ' + test.label + ': teacher/public reads ' + counts.join('/'));
    }
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error(error.stack);
  process.exitCode = 1;
});
