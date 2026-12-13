// Production-build A/B smoke test using only a disposable loopback classroom.
// Run with a local dist and optional --legacy (serial reads) or --zip (combined-build export).
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.argv[2] ?? 'frontend/dist');
const legacy = process.argv.includes('--legacy');
const testZip = process.argv.includes('--zip');
// Tiny synthetic ZIP containing only submission.txt and attachments/fixture.txt.
const fixtureZip = Buffer.from(
  'UEsDBBQAAAAAAGuriF0hGm4wJAAAACQAAAAOAAAAc3VibWlzc2lvbi50eHRTeW50aGV0aWMgc3VibWlzc2lvbiBleHBvcnQg'
  + 'd2l0bmVzcwpQSwMEFAAAAAAAa6uIXfkjjbQkAAAAJAAAABcAAABhdHRhY2htZW50cy9maXh0dXJlLnR4dFN5bnRoZXRpYyBh'
  + 'dHRhY2htZW50IGV4cG9ydCB3aXRuZXNzClBLAQIUAxQAAAAAAGuriF0hGm4wJAAAACQAAAAOAAAAAAAAAAAAAACAAQAAAABz'
  + 'dWJtaXNzaW9uLnR4dFBLAQIUAxQAAAAAAGuriF35I420JAAAACQAAAAXAAAAAAAAAAAAAACAAVAAAABhdHRhY2htZW50cy9m'
  + 'aXh0dXJlLnR4dFBLBQYAAAAAAgACAIEAAACpAAAAAAA=',
  'base64',
);
const exportPath = '/api/submissions/7101/export';
let exportReads = 0;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const MIME = {
  '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
};
const sample = '/teacher/assignments/71/submissions';
const profile = { id: '19', username: 'fixture teacher', nickname: 'Fixture Teacher', role: 'TEACHER' };
const assignment = { id: 71, courseId: 7, courseName: 'Fixture Seminar', title: 'Fixture assignment', maxScore: 100, dueDate: '2090-01-02T00:00:00Z' };
const submission = { id: 7101, assignmentId: 71, studentId: 201, studentName: 'Fixture Alice', status: 'submitted', submittedAt: '2026-01-01T10:00:00Z', fileName: 'fixture.png', content: 'Fixture submission text' };
const statusFixtures = [
  { id: 204, name: 'Fixture Drew', submittedAt: '2026-01-01T10:00:00Z', until: '2090-01-02T00:00:00Z', status: /^(已退回|Returned)$/i },
  { id: 205, name: 'Fixture Evan', submittedAt: '2026-01-01T10:00:00Z', until: '2026-01-03T00:00:00Z', status: /^(未提交|Not submitted|Unsubmitted)$/i },
  { id: 206, name: 'Fixture Finn', submittedAt: '2026-01-04T10:00:00Z', until: '2026-01-03T00:00:00Z', status: /^(已提交|Submitted)$/i },
];
const submissions = [submission, ...statusFixtures.map(({ id, name, submittedAt }) => ({
  id: 6900 + id, assignmentId: 71, studentId: id, studentName: name, status: 'submitted', submittedAt,
}))];
const roster = [
  { id: 201, nickname: 'Fixture Alice' }, { id: 202, nickname: 'Fixture Blake' }, { id: 203, nickname: 'Fixture Casey' },
  ...statusFixtures.map(({ id, name }) => ({ id, nickname: name })),
];
const grades = [
  { id: 991, studentId: 203, status: 'published', score: 90 },
  ...statusFixtures.map(({ id, until }) => ({
    id: id + 991, studentId: id, status: 'returned', updatedAt: '2026-01-02T10:00:00Z', resubmitUntil: until,
  })),
];
const optionalPaths = new Map([
  ['stats', '/api/assignments/71/submission-stats'],
  ['roster', '/api/courses/7/students'],
  ['grades', '/api/grades/assignment/71/page'],
]);
const submissionsPath = '/api/assignments/71/submissions';
const parallelPaths = new Map([['submissions', submissionsPath], ...optionalPaths]);
const gradeReads = [];
const pending = new Map();
let holdListReads = !legacy;
let failingRead;
const attachmentReads = [];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xy0kAAAAASUVORK5CYII=', 'base64');
function reply(res, data) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ code: 200, message: 'ok', data }));
}
async function listed(res, label, data, delay) {
  const row = { label, start: performance.now() };
  gradeReads.push(row);
  if (holdListReads && parallelPaths.has(label)) {
    await new Promise(resolve => pending.set(label, resolve));
  } else if (delay) {
    await pause(160);
  }
  row.end = performance.now();
  if (failingRead === label) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ code: 503, message: 'Fixture service unavailable' }));
  }
  return reply(res, data);
}
async function serve(req, res) {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
  if (pathname.startsWith('/api/')) {
    if (pathname === '/api/auth/login' && req.method === 'POST') {
      req.resume();
      return reply(res, { user: profile, accessToken: 'fixture-token', refreshToken: 'fixture-refresh' });
    }
    if (req.method !== 'GET') return res.writeHead(405).end();
    if (pathname === '/api/users/profile') return reply(res, profile);
    if (pathname === '/api/assignments/71') return listed(res, 'assignment', assignment, false);
    if (pathname === submissionsPath) return listed(res, 'submissions', { items: submissions, total: submissions.length }, true);
    if (pathname === '/api/assignments/71/submission-stats') return listed(res, 'stats', { totalEnrolled: roster.length, submittedCount: submissions.length, unsubmittedCount: roster.length - submissions.length }, true);
    if (pathname === '/api/courses/7/students') return listed(res, 'roster', { items: roster }, true);
    if (pathname === '/api/grades/assignment/71/page') {
      return listed(res, 'grades', { items: grades }, true);
    }
    if (testZip && pathname === exportPath) {
      exportReads++;
      return res.writeHead(200, { 'Content-Type': 'application/zip' }).end(fixtureZip);
    }
    if (pathname === '/api/submissions/7101') return reply(res, submission);
    if (pathname === '/api/submissions/7101/grade' || pathname === '/api/ability/teacher/report/latest') return reply(res, null);
    if (pathname === '/api/files/related') {
      attachmentReads.push('related:' + searchParams.get('purpose') + ':' + searchParams.get('relatedId'));
      return reply(res, [{ id: 501, originalName: 'fixture.png', fileSize: png.length }]);
    }
    if (pathname === '/api/files/501/preview') {
      attachmentReads.push('preview');
      return res.writeHead(200, { 'Content-Type': 'image/png' }).end(png);
    }
    if (/unread.*count/i.test(pathname)) return reply(res, 0);
    return reply(res, []);
  }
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
  const requestedZipChunks = [];
  const zipChunk = testZip ? await findZipChunk() : null;
  const server = http.createServer((req, res) => { void serve(req, res).catch(() => res.destroy()); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    const { default: binary } = await import('@sparticuz/chromium');
    browser = await chromium.launch({ args: binary.args, executablePath: await binary.executablePath(), headless: true });
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1420, height: 960 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(55000);
    await page.addInitScript(() => localStorage.setItem('locale', 'zh-CN'));
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    if (zipChunk) {
      page.on('request', req => {
        const url = new URL(req.url());
        if (url.origin === origin && url.pathname === '/assets/' + zipChunk) {
          requestedZipChunks.push(url.pathname);
        }
      });
    }
    await page.goto(origin + '/auth/login?redirect=' + encodeURIComponent(sample), { waitUntil: 'domcontentloaded' });
    await page.locator('input#username').fill('fixture teacher');
    await page.locator('input#password').fill('disposable fixture password');
    await page.locator('form button[type=submit]').click();
    await page.waitForURL('**' + sample);
    if (!legacy) {
      const deadline = performance.now() + 55000;
      while (pending.size < parallelPaths.size && performance.now() < deadline) await pause(20);
      assert.equal(pending.size, 4, 'all list reads must be waiting before the first reply');
      holdListReads = false;
      const loading = page.getByText(/^(正在加载[.。…]*|Loading[.。…]*)$/i);
      for (const [i, [label, release]] of [...pending].reverse().entries()) {
        const received = page.waitForResponse(r => new URL(r.url()).pathname === parallelPaths.get(label));
        release();
        assert.equal((await received).status(), 200);
        if (i < parallelPaths.size - 1) {
          await loading.waitFor();
          assert.equal(await page.getByText('Fixture Alice', { exact: true }).count(), 0);
        }
      }
      pending.clear();
    }
    const row = name => page.locator('.relative').filter({ has: page.getByText(name, { exact: true }) }).filter({ has: page.getByRole('button', { name: /批改|评分|Grade/i }) }).last();
    await page.getByText('Fixture Alice', { exact: true }).waitFor();
    await page.getByText('Fixture Blake', { exact: true }).waitFor();
    await page.getByText('Fixture Casey', { exact: true }).waitFor();
    await row('Fixture Alice').getByText(/^(已提交|Submitted)$/i).waitFor();
    await row('Fixture Blake').getByText(/^(未提交|Not submitted|Unsubmitted)$/i).first().waitFor();
    await row('Fixture Casey').getByText(/^(已评分|已批改|Graded)$/i).waitFor();
    for (const fixture of statusFixtures) {
      await row(fixture.name).getByText(fixture.status).first().waitFor();
    }
    const baseline = gradeReads.slice();
    assert.equal(baseline[0].label, 'assignment');
    const listReads = baseline.slice(1);
    assert.deepEqual(listReads.map(r => r.label).sort(), [...parallelPaths.keys()].sort());
    assert.ok(listReads.every(r => r.start >= baseline[0].end));
    if (legacy) {
      assert.equal(listReads[0].label, 'submissions');
      for (let i = 1; i < listReads.length; i++) assert.ok(listReads[i].start >= listReads[i - 1].end);
    } else {
      assert.ok(Math.max(...listReads.map(r => r.start)) < Math.min(...listReads.map(r => r.end)),
        'the submissions, stats, roster and grades reads must overlap');
      assert.deepEqual(
        [...listReads].sort((a, b) => a.end - b.end).map(r => r.label),
        [...listReads].reverse().map(r => r.label),
        'fixture replies in reverse arrival order',
      );
    }
    assert.deepEqual(attachmentReads, []);
    await row('Fixture Alice').getByRole('button', { name: /批改|评分|Grade/i }).click();
    await page.waitForURL('**/teacher/assignments/71/submissions/7101/grade');
    await page.getByText('fixture.png', { exact: true }).waitFor();
    assert.deepEqual(attachmentReads, []);
    const actions = page.locator('.glass-ultraThin').filter({ has: page.getByText('fixture.png', { exact: true }) }).filter({ has: page.getByRole('button') }).last();
    const previewReply = page.waitForResponse(r => new URL(r.url()).pathname === '/api/files/501/preview');
    await actions.getByRole('button').first().click();
    assert.equal((await previewReply).status(), 200);
    assert.deepEqual(attachmentReads, ['related:submission:7101', 'preview']);
    if (testZip) {
      assert.equal(requestedZipChunks.length, 0, 'list, grading and preview must not load JSZip');
      assert.equal(exportReads, 0, 'ZIP endpoint must not be called before download');
      await page.keyboard.press('Escape');
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: /导出提交|Export submission/i }).click();
      const file = await download;
      assert.equal(file.suggestedFilename(), 'submission_7101.zip');
      const zip = await file.path();
      assert.equal(execFileSync('unzip', ['-p', zip, 'submission.txt'], { encoding: 'utf8' }),
        'Synthetic submission export witness\n');
      assert.equal(execFileSync('unzip', ['-p', zip, 'attachments/fixture.txt'], { encoding: 'utf8' }),
        'Synthetic attachment export witness\n');
      assert.equal(exportReads, 1);
      assert.equal(requestedZipChunks.length, 1);
      console.log('PASS teacher ZIP: no eager loading, one library and export request on click, downloaded contents intact');
      return;
    }
    for (const label of ['stats', 'roster', 'grades', 'submissions']) {
      failingRead = label;
      gradeReads.length = 0;
      await page.goto(origin + sample, { waitUntil: 'domcontentloaded' });
      if (label === 'submissions') {
        const retry = page.getByRole('button', { name: /重试|retry/i });
        await retry.waitFor();
        if (legacy) assert.deepEqual(gradeReads.map(r => r.label), ['assignment', 'submissions']);
        failingRead = undefined;
        await retry.click();
      }
      await row('Fixture Alice').getByText(/^(已提交|Submitted)$/i).waitFor();
      if (label === 'roster') {
        assert.equal(await page.getByText('Fixture Blake', { exact: true }).count(), 0);
        assert.equal(await page.getByText('Fixture Casey', { exact: true }).count(), 0);
      } else {
        await row('Fixture Blake').getByText(/^(未提交|Not submitted|Unsubmitted)$/i).first().waitFor();
        if (label === 'grades') {
          await row('Fixture Casey').getByText(/^(未提交|Not submitted|Unsubmitted)$/i).first().waitFor();
        } else {
          await row('Fixture Casey').getByText(/^(已评分|已批改|Graded)$/i).waitFor();
        }
      }
      if (label === 'stats') await page.getByText(/统计加载失败|Stats load failed/i).first().waitFor();
      const expected = ['assignment', 'grades', 'roster', 'stats', 'submissions'];
      if (label === 'submissions') {
        expected.push('submissions');
        if (!legacy) expected.push('grades', 'roster', 'stats');
      }
      assert.deepEqual(gradeReads.map(r => r.label).sort(), expected.sort());
      assert.deepEqual(attachmentReads, ['related:submission:7101', 'preview']);
    }
    console.log('PASS teacher submissions: five reads, return/expiry/resubmission states, isolated read failures, primary retry and lazy preview (' + (legacy ? 'serial' : 'parallel') + ')');
    console.log(JSON.stringify(baseline.map(({ label, start, end }) => ({ label, startMs: Math.round(start - baseline[0].start), durationMs: Math.round(end - start) }))));
  } finally {
    for (const release of pending.values()) release();
    pending.clear();
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

async function findZipChunk() {
  const assets = await fs.readdir(path.join(dist, 'assets'));
  const matches = assets.filter(name => /^(?:jszip\.min|vendor-jszip)-[\w-]+\.js$/.test(name));
  assert.equal(matches.length, 1, 'Expected the combined front-end build with one JSZip chunk');
  try {
    execFileSync('unzip', ['-v'], { stdio: 'ignore' });
  } catch {
    throw new Error('The teacher ZIP test requires unzip on PATH.');
  }
  return matches[0];
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
