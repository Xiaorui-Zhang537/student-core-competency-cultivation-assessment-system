// Synthetic student course detail over the loopback SPA. --serial-baseline compares the old request order.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.argv[2]);
const serial = process.argv.includes('--serial-baseline');
const profile = { id: '2002', username: 'Fixture student', role: 'STUDENT' };
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
const calls = [];
let failed = false;
let releaseProgress;

function reply(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ code: status, message: status === 200 ? 'ok' : 'Fixture temporary failure', data }));
}

async function serve(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;
  if (p === '/api/users/profile') return reply(res, profile);
  if (p === '/api/courses/7') return reply(res, { id: 7, title: 'Fixture course' });
  if (p === '/api/lessons/course/7') return reply(res, [
    { id: 14, title: 'Later fixture lesson', orderIndex: 4 },
    { id: '11', title: 'First fixture lesson', chapterId: 31, orderIndex: 1 },
    { id: 12, title: 'Second fixture lesson', chapterId: 31, orderIndex: 2, progress: 99.6 },
    { id: 13, title: 'Next fixture lesson', orderIndex: 3, isCompleted: true },
    { id: 15, title: 'Tied fixture lesson', chapterId: 31, orderIndex: 2, isCompleted: true },
    { id: 16, title: 'Tied fixture chapter lesson', chapterId: 32, orderIndex: 1, isCompleted: true },
    { id: 17, title: 'Earliest fixture chapter lesson', chapterId: 33, orderIndex: 0, isCompleted: true },
  ]);
  if (p === '/api/lessons/course/7/student-progress') {
    calls.push('lesson progress');
    releaseProgress = () => reply(res, [{ lessonId: 11, progress: 100 }, { lessonId: '13', progress: 40 }]);
    return;
  }
  if (p === '/api/students/courses/7/progress') {
    calls.push('overall progress');
    return failed ? reply(res, null, 503) : reply(res, { progress: 0 });
  }
  if (p === '/api/lessons/course/7/progress-percentage') {
    calls.push('fallback percentage');
    return reply(res, 73);
  }
  if (p === '/api/students/assignments' && url.searchParams.get('courseId') === '7') {
    calls.push('assignments');
    return failed ? reply(res, null, 503) : reply(res, { items: [{ status: 'pending' }, { status: 'graded' }], total: 2 });
  }
  if (p === '/api/files/related' && url.searchParams.get('purpose') === 'course_material' && url.searchParams.get('relatedId') === '7') {
    calls.push('materials');
    return reply(res, [{ id: 55, originalName: 'fixture-handout.pdf', fileSize: 123 }]);
  }
  if (p === '/api/students/courses/7/participants') {
    calls.push('participants');
    return reply(res, { teachers: [{ id: 307, name: 'Fixture teacher' }], classmates: [profile, { id: 2003, name: 'Fixture classmate' }] });
  }
  if (p === '/api/users/307/profile') {
    calls.push('teacher profile');
    return failed ? reply(res, null, 503) : reply(res, { name: 'Fixture teacher profile' });
  }
  if (p.startsWith('/api/')) return reply(res, /unread.*count/i.test(p) ? 0 : []);

  const candidate = path.resolve(dist, '.' + p);
  if (candidate !== dist && !candidate.startsWith(dist + path.sep)) return res.writeHead(404).end();
  const file = path.extname(candidate) ? candidate : path.join(dist, 'index.html');
  try {
    const bytes = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream' });
    res.end(bytes);
  } catch {
    res.writeHead(404).end();
  }
}

async function until(fn, description) {
  for (let i = 0; i < 500; i++) {
    if (fn()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(description + ': ' + calls.join(', '));
}

async function main() {
  const server = http.createServer((req, res) => { void serve(req, res).catch(() => res.destroy()); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    const { default: binary } = await import('@sparticuz/chromium');
    browser = await chromium.launch({ args: binary.args, executablePath: await binary.executablePath(), headless: true });
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.setDefaultTimeout(30000);
    await page.addInitScript(() => {
      localStorage.setItem('locale', 'zh-CN');
      localStorage.setItem('token', 'fixture-token');
      localStorage.setItem('userId', '2002');
    });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());

    for (failed of [false, true]) {
      calls.length = 0;
      releaseProgress = undefined;
      await page.goto(origin + '/student/courses/7', { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { name: 'Fixture course', exact: true }).waitFor();
      await until(() => !!releaseProgress, 'lesson progress started');
      const attachments = page.getByText('fixture-handout.pdf', { exact: true }).first();
      const classmate = page.getByRole('button', { name: 'Fixture classmate', exact: true });
      assert.equal(await page.getByRole('button', { name: 'Fixture student', exact: true }).count(), 0);
      const teacher = page.getByText(failed ? 'Fixture teacher' : 'Fixture teacher profile', { exact: true }).first();
      const assignmentSummary = page.getByText(failed ? /:\s*0 \/ 0$/ : /:\s*2 \/ 1$/).first();
      if (serial) {
        assert.deepEqual(calls, ['lesson progress']);
      } else {
        await Promise.all([attachments.waitFor(), classmate.waitFor(), teacher.waitFor(), assignmentSummary.waitFor()]);
        await until(() => calls.includes('overall progress'), 'overall progress starts while lesson progress is held');
        if (!failed) {
          // A zero aggregate can resolve via its own percentage endpoint before lesson progress settles.
          await page.locator('div.h-2 > div[style="width: 73%;"]').first().waitFor();
        }
      }
      releaseProgress();
      await Promise.all([attachments.waitFor(), classmate.waitFor(), teacher.waitFor(), assignmentSummary.waitFor()]);
      await page.locator('div.h-2 > div[style="width: ' + (failed ? '57%' : '73%') + ';"]').first().waitFor();
      // A rounded row may be marked complete without increasing the raw fallback course count.
      for (const [title, complete] of [['First', true], ['Second', true], ['Next', false], ['Later', false]]) {
        const row = page.locator('div.p-4.border.rounded-xl.glass-ultraThin').filter({ has: page.getByRole('heading', { name: title + ' fixture lesson', exact: true }) });
        await row.waitFor();
        assert.equal(await row.getByText(/^(已完成|Completed)$/).count(), Number(complete), title);
      }
      // Check numbering, stable order for ties, ungrouped last, and independent expansion.
      const chapterGroups = [
        [/^(第1章|Chapter 1)$/, ['Earliest fixture chapter lesson']],
        [/^(第2章|Chapter 2)$/, ['First fixture lesson', 'Second fixture lesson', 'Tied fixture lesson']],
        [/^(第3章|Chapter 3)$/, ['Tied fixture chapter lesson']],
        [/^(未分组|Ungrouped)$/, ['Next fixture lesson', 'Later fixture lesson']],
      ];
      const lessonRows = 'div.p-4.border.rounded-xl.glass-ultraThin h3';
      assert.deepEqual(await page.locator(lessonRows).allTextContents(), chapterGroups.flatMap(([, titles]) => titles));
      for (const [name, titles] of chapterGroups) {
        const group = page.getByText(name).locator('../..');
        assert.deepEqual(await group.locator(lessonRows).allTextContents(), titles);
      }
      const chapter = page.getByText(chapterGroups[1][0]).locator('..');
      const second = page.getByRole('heading', { name: 'Second fixture lesson', exact: true });
      await chapter.getByRole('button', { name: /^(收起|Collapse)$/i }).click();
      await second.waitFor({ state: 'hidden' });
      assert(await page.getByRole('heading', { name: 'Tied fixture chapter lesson', exact: true }).isVisible());
      await chapter.getByRole('button', { name: /^(展开|Expand)$/i }).click();
      await second.waitFor({ state: 'visible' });
      const expected = ['lesson progress', 'overall progress', 'assignments', 'materials', 'participants', 'teacher profile'];
      if (!failed) expected.push('fallback percentage');
      assert.deepEqual([...calls].sort(), expected.sort(), 'each course API is called once');
      await page.getByRole('button', { name: /^(继续学习|Continue Learning)$/i }).click();
      await page.waitForURL('**/student/lessons/13');
      console.log((failed ? 'Failure fallbacks' : 'Normal course') + ': ' + calls.join(' → '));
    }
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
