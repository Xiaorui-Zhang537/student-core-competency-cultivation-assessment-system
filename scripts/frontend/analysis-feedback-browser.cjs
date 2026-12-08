// Positive browser regression against a built SPA with only loopback fixtures.
// In a disposable dir install playwright@1.65.2 and @sparticuz/chromium@158.0.1,
// copy this script there and run: node analysis-feedback-browser.cjs /path/to/frontend/dist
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
const names = { 7: 'Fixture Alpha', 8: 'Fixture Beta' };
let reportHold, gradeHold, stage = 'old-report';
const reads = [];
const report = (id, feedback) => ({
  ...(id ? { courseId: id } : {}), title: 'Fixture report', createdAt: '2026-01-02',
  trendsAnalysis: JSON.stringify({ overall: { holistic_feedback: feedback } }),
});
const grade = feedback => ({ items: [{
  assignmentId: 70, score: 80, gradedAt: '2026-01-01', assignment: { title: 'Fixture essay' }, feedback,
}] });
function reply(response, data) {
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ code: 200, message: 'ok', data }));
}
async function until(fn, description) {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await pause(50);
  }
  assert.fail(description + ' (' + reads.join(', ') + ')');
}
async function serve(request, response) {
  const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1');
  if (pathname.startsWith('/api/')) {
    const id = searchParams.get('courseId');
    if (pathname === '/api/auth/login') {
      request.resume();
      return reply(response, { user: profile, accessToken: 'fixture-token', refreshToken: 'fixture-refresh' });
    }
    if (pathname === '/api/users/profile') return reply(response, profile);
    if (pathname === '/api/students/my-courses/paged') {
      return reply(response, { items: Object.entries(names).map(([id, title]) => ({ id, title })) });
    }
    if (pathname === '/api/grades/student/2002/page') {
      if (searchParams.get('size') === '500' && stage === 'old-grade' && id === '7') {
        gradeHold = () => reply(response, grade('Stale Alpha teacher feedback'));
        return;
      }
      return reply(response, id === '8' && stage === 'teacher-fallback' ? grade('Beta teacher feedback') : { items: [] });
    }
    if (pathname === '/api/ability/student/report/latest-by-context') {
      reads.push(stage + ':' + id);
      if ((stage === 'old-report' || stage === 'old-same-course') && id === '7') {
        const data = report(stage === 'old-report' ? 7 : null, 'Stale Alpha report');
        reportHold = () => reply(response, data);
        return;
      }
      if (stage === 'empty' || stage === 'teacher-fallback') return reply(response, null);
      if (stage === 'new-beta') return reply(response, { courseId: 8, title: 'Fixture report', recommendations: 'Current Beta report' });
      if (id === '7') return reply(response, report(7, 'Current Alpha report'));
      return reply(response, report(8, 'Current Beta report'));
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
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => localStorage.setItem('locale', 'zh-CN'));
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin + '/auth/login', { waitUntil: 'domcontentloaded' });
    await page.locator('input#username').fill('fixture student');
    await page.locator('input#password').fill('disposable fixture password');
    await page.locator('form button[type=submit]').click();
    await page.waitForURL('**/student/dashboard');
    const legacy = process.argv.includes('--legacy');
    await page.getByRole('button', { name: /^(成绩分析|Performance|Analytics|Grade Analysis)$/i }).first().click();
    await page.waitForURL('**/student/analysis');
    const feedback = text => page.getByText(text, { exact: true });
    const select = id => page.getByRole('button', { name: names[id], exact: true });
    const switchCourse = async (from, to, next) => {
      stage = next;
      await select(from).click();
      await select(to).last().click();
      await select(to).waitFor();
    };
    const checkLate = async (send, urlMatch, stale, current) => {
      const wait = page.waitForResponse(urlMatch);
      send();
      await (await wait).finished();
      if (legacy) await feedback(stale).waitFor();
      else {
        // Allow the response body and Vue's ensuing render to finish.
        await pause(120);
        assert.equal(await feedback(stale).count(), 0);
        await feedback(current).waitFor();
      }
    };
    const reportResponse = r => new URL(r.url()).pathname === '/api/ability/student/report/latest-by-context';
    await until(() => Boolean(reportHold), 'first report held');
    await switchCourse(7, 8, 'new-beta');
    await until(() => reads.includes('new-beta:8'), 'Beta report requested');
    // Mount the real lazy trends section by scrolling its wrapper into view.
    await page.locator('.perf-section--large').last().scrollIntoViewIfNeeded();
    await feedback('Current Beta report').waitFor();
    await checkLate(reportHold, reportResponse, 'Stale Alpha report', 'Current Beta report');

    await switchCourse(8, 7, 'empty');
    await until(() => reads.includes('empty:7'), 'empty report read');
    const feedbackCard = feedback(/^(最近作业评价|Latest Assignment Feedback)$/).locator('../..');
    await feedbackCard.getByText(/^(无内容|暂无评价|No content|No data)$/i).waitFor();
    assert.equal(await feedback('Current Beta report').count(), 0);
    assert.equal(await feedback('Stale Alpha report').count(), 0);

    await switchCourse(7, 8, 'teacher-fallback');
    await until(() => reads.includes('teacher-fallback:8'), 'teacher fallback report read');
    await feedback('Beta teacher feedback').waitFor();
    await switchCourse(8, 7, 'old-grade');
    await until(() => Boolean(gradeHold), 'Alpha teacher feedback held');
    if (!legacy) assert.equal(await feedback('Beta teacher feedback').count(), 0, 'clear old course while new responses pending');
    await switchCourse(7, 8, 'grade-race-beta');
    await feedback('Current Beta report').waitFor();
    await checkLate(gradeHold, r => new URL(r.url()).pathname === '/api/grades/student/2002/page',
      'Stale Alpha teacher feedback', 'Current Beta report');

    reportHold = null;
    await switchCourse(8, 7, 'old-same-course');
    await until(() => Boolean(reportHold), 'old Alpha report without course marker held');
    await switchCourse(7, 8, 'round-trip-beta');
    await until(() => reads.includes('round-trip-beta:8'), 'new Beta selection read');
    await switchCourse(8, 7, 'round-trip-alpha');
    await feedback('Current Alpha report').waitFor();
    await checkLate(reportHold, reportResponse, 'Stale Alpha report', 'Current Alpha report');
    console.log('PASS ' + (legacy ? 'legacy reproduction' : 'candidate regression') +
      ': cross-course report and teacher response, same-course round trip, null report and teacher fallback');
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
