// Synthetic teacher-pasted text only. Queue changes are local; never upload or start grading.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2])
const before = process.argv[3] === 'before'
assert(['before', 'after'].includes(process.argv[3]))
const origin = 'http://127.0.0.1:39742'
async function main() {
  const exe = process.env.CHROMIUM_EXECUTABLE
  const bin = !exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch(exe ? { executablePath: exe, headless: true } : { executablePath: await bin.executablePath(), args: bin.args, headless: true })
  const tests = [
    // selected index, removed index ('clear' clears then adds), baseline/candidate active item
    ['preceding-middle', 3, 1, 0, 2, 1], ['preceding-last', 3, 2, 0, null, 2],
    ['selected-last', 3, 2, 2, null, 1], ['selected-middle', 3, 1, 1, 2, 2],
    ['selected-first', 3, 0, 0, 1, 1], ['subsequent', 3, 1, 2, 1, 1],
    ['clear-then-add', 3, 2, 'clear', null, 3], ['only-then-add', 1, 0, 0, 1, 1]
  ]
  try {
    for (const [mode, n, selected, remove, oldResult, newResult] of process.argv.includes('--smoke') ? tests.filter(x => ['preceding-middle', 'clear-then-add'].includes(x[0])) : tests) {
      const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
      const errors = [], writes = []
      try {
        await page.addInitScript(() => { localStorage.setItem('locale', 'zh-CN'); localStorage.setItem('token', 'fixture-only'); window.EventSource = class { addEventListener() {} close() {} } })
        page.on('pageerror', e => errors.push(e.message))
        await page.routeWebSocket('**/*', ws => ws.close())
        await page.route('**/*', async route => {
          const req = route.request(), u = new URL(req.url()), p = u.pathname
          if (req.method() !== 'GET') { writes.push(req.method() + ' ' + p); return route.abort() }
          if (u.origin !== origin) return route.abort()
          if (!p.startsWith('/api/')) {
            const f = path.resolve(dist, path.extname(p) ? '.' + p : 'index.html')
            return f.startsWith(dist + path.sep) ? route.fulfill({ path: f }).catch(() => route.abort()) : route.abort()
          }
          let data = []
          if (p === '/api/users/profile') data = { id: '12', username: 'Fixture Teacher', role: 'TEACHER' }
          else if (p === '/api/assignments' || p === '/api/courses') data = { items: [], total: 0, page: 1, size: 200, totalPages: 0 }
          else if (/unread.*count/i.test(p)) data = 0
          return route.fulfill({ json: { code: 200, data } })
        })
        await page.goto(origin + '/teacher/ai-grading', { waitUntil: 'domcontentloaded' })
        const root = page.locator('main.flex-1')
        const rows = root.locator('li').filter({ has: page.getByRole('button', { name: '移除', exact: true }) })
        const names = [], expected = []
        const add = async () => {
          await root.getByPlaceholder('粘贴作文文本（支持直接文本批改，无需上传文件）').fill('Synthetic draft ' + names.length)
          await root.getByRole('button', { name: '添加为待批改文本', exact: true }).click()
          const name = await rows.last().locator('[title]').getAttribute('title')
          assert.match(name, /^text_\d+\.txt$/)
          assert.ok(!names.includes(name))
          names.push(name); expected.push(name)
        }
        const verify = async (active) => {
          const selectedRows = rows.locator('div[title]').filter({ visible: true })
          assert.deepEqual(await selectedRows.allTextContents(), expected)
          const highlighted = await rows.evaluateAll(nodes => nodes.filter(node => node.classList.contains('border-primary-400/60')).map(node => node.querySelector('[title]').textContent))
          assert.deepEqual(highlighted, active ? [active] : [])
          if (active) assert.equal(await root.getByRole('heading', { name: active, exact: true }).count(), 1)
          else assert.ok(await root.getByText('请选择左侧文件或来源以查看结果', { exact: true }).isVisible())
          assert.equal(await root.getByRole('button', { name: '开始批改', exact: true }).isEnabled(), expected.length > 0)
        }
        for (let i = 0; i < n; i++) await add()
        await rows.nth(selected).click()
        await verify(names[selected])
        if (remove === 'clear') {
          await root.getByRole('button', { name: '清空', exact: true }).click()
          expected.length = 0; await verify(null); await add()
        } else {
          await rows.nth(remove).getByRole('button', { name: '移除', exact: true }).click()
          expected.splice(remove, 1)
          if (!expected.length) { await verify(null); await add() }
        }
        const k = before ? oldResult : newResult
        await verify(k === null ? null : names[k])
        assert.deepEqual(writes, []); assert.deepEqual(errors, [])
        console.log('PASS', mode, { queueLength: expected.length, originalActiveOrdinal: k, writes: writes.length, pageErrors: errors.length })
      } finally { await page.close() }
    }
  } finally { await browser.close() }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
