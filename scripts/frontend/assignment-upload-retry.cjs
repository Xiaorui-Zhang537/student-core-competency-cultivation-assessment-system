// Run against a local Vite production preview on 127.0.0.1:5179.
// Install playwright@1.65.2 and @sparticuz/chromium@158.0.1 in a disposable npm project (Linux),
// copy this script into that project, then run: node assignment-upload-retry.cjs
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const origin = 'http://127.0.0.1:5179';
const assignment = '/api/assignments/1055';
const uploadPath = '/api/files/upload';

async function main() {
  const { default: binary } = await import('@sparticuz/chromium');
  const browser = await chromium.launch({
    args: binary.args,
    executablePath: await binary.executablePath(),
    headless: true,
  });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      localStorage.setItem('token', 'synthetic-only');
      localStorage.setItem('locale', 'zh-CN');
    });
    const uploads = [];
    const submits = [];
    let stored = null;
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const path = url.pathname;
      if (!path.startsWith('/api/')) return route.continue();
      const reply = data => route.fulfill({ json: { code: 200, message: 'ok', data } });
      if (path === '/api/users/profile') return reply({ id: '2001', username: 'fixture', role: 'STUDENT' });
      if (path === assignment) return reply({ id: '1055', title: 'Fixture', status: 'published' });
      if (path === assignment + '/submission') return reply(stored);
      if (path === uploadPath) {
        const filename = route.request().postData().match(/filename="([^"]+)"/)?.[1];
        uploads.push(filename);
        if (uploads.length === 1) return route.abort('connectionfailed');
        if (filename === 'kept.txt') await held;
        const id = filename === 'kept.txt' ? '7001' : '7002';
        return reply({ id, originalName: filename, fileName: filename, size: 4 });
      }
      if (path === assignment + '/submit') {
        const body = route.request().postDataJSON();
        submits.push(body);
        stored = { ...body, id: '9001', assignmentId: '1055', studentId: '2001', status: 'submitted' };
        return reply(stored);
      }
      return reply([]);
    });
    const file = name => ({ name, mimeType: 'text/plain', buffer: Buffer.from('test') });
    const retry = file('retry.txt');
    await page.goto(origin + '/student/assignments/1055/submit', { waitUntil: 'domcontentloaded' });
    await page.locator('textarea').first().fill('fixture text');
    const input = page.locator('input[type=file]').first();
    const submit = page.getByRole('button', { name: /^(提交作业|Submit Assignment)$/ });
    const siblingStarted = page.waitForRequest(req => new URL(req.url()).pathname === uploadPath
        && req.postData()?.includes('filename="kept.txt"'));
    await input.setInputFiles([retry, file('kept.txt')]);
    await siblingStarted.catch(error => {
      throw new Error('The sibling did not start. Observed uploads: ' + JSON.stringify(uploads), { cause: error });
    });
    assert.equal(await submit.isDisabled(), true);
    assert.equal(submits.length, 0);
    release();
    await page.getByText(/上传失败|Upload Failed/i).first().waitFor();
    await page.getByText(/已上传文件|Uploaded files/i).first().waitFor();
    assert.equal(await page.getByText('retry.txt', { exact: true }).count(), 0);
    assert.equal(await submit.isEnabled(), true);
    const retryCompleted = page.waitForResponse(res => new URL(res.url()).pathname === uploadPath
        && res.request().postData()?.includes('filename="retry.txt"') && res.ok());
    await input.setInputFiles(retry);
    await retryCompleted;
    await page.getByText('retry.txt', { exact: true }).last().waitFor();
    const saved = page.waitForResponse(res => new URL(res.url()).pathname === assignment + '/submit' && res.ok());
    await submit.click();
    await saved;
    assert.deepEqual(uploads, ['retry.txt', 'kept.txt', 'retry.txt']);
    assert.deepEqual(submits.map(body => body.fileIds), [[7001, 7002]]);
    console.log('PASS: failed upload clears only its selection, sibling finishes, identical file retries, final payload contains two successful IDs');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
