// Local built SPA, with synthetic student state and uploads intercepted by Playwright.
// Run from the repository with scripts/frontend/run-browser-smoke.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};
const assignment = '/api/assignments/1055';
const uploadPath = '/api/files/upload';

async function main() {
  assert.equal(process.argv.length, 3, 'Expected the local production dist directory');
  const dist = path.resolve(process.argv[2]);
  await fs.access(path.join(dist, 'index.html'));
  const serve = async (req, res) => {
    const { pathname } = new URL(req.url, 'http://127.0.0.1');
    const file = path.extname(pathname) ? path.resolve(dist, '.' + pathname) : path.join(dist, 'index.html');
    if (req.method !== 'GET' || pathname.startsWith('/api/') || !file.startsWith(dist + path.sep)) {
      return res.writeHead(404).end();
    }
    try {
      const body = await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  };
  const server = http.createServer((req, res) => { void serve(req, res).catch(() => res.destroy()); });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    const { default: binary } = await import('@sparticuz/chromium');
    browser = await chromium.launch({
      args: binary.args, executablePath: await binary.executablePath(), headless: true,
    });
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
    // The page announces the upload outcome after the batch has settled.
    release();
    await page.getByText(/上传失败|Upload Failed/i).first().waitFor();
    await page.getByText('kept.txt', { exact: true }).last().waitFor();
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
    assert.deepEqual(submits.map(body => [body.content, body.fileIds]), [['fixture text', [7001, 7002]]]);
    console.log('PASS: failed upload clears only its selection, sibling finishes, identical file retries, final payload contains two successful IDs');
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
