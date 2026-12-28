// Real student-detail UI, two behavior windows for ONE synthetic learner in ONE course.
// Intercept every read locally; no backend, account, model call, or external site.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir, mode, ...selected] = process.argv.slice(2), after = mode === 'after'
assert.ok(['before', 'after'].includes(mode))
const dist = path.resolve(dir), origin = 'http://127.0.0.1:39664'
const cases = ['student-late', 'late', 'older-error', 'pending', 'aba', 'back', 'error-retry', 'refresh-error']
function deferred() { let open; const wait = new Promise(r => { open = r }); return { open, wait } }
async function run(browser, test) {
  assert.ok(cases.includes(test))
  const student = test === 'student-late'
  const role = student ? 'STUDENT' : ['back', 'older-error'].includes(test) ? 'ADMIN' : 'TEACHER'
  const ctx = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  const page = await ctx.newPage(), reads = [], errors = [], writes = []
  const controls = Array.from({ length: 4 }, () => ({ started: deferred(), release: deferred() }))
  page.setDefaultTimeout(12000)
  const card = page.locator('.perf-section').filter({ has: page.getByRole('heading', { name: 'Behavior Evidence', exact: true }) })
  const mark = n => 'Fixture evidence read ' + n
  const row = n => card.getByText(mark(n), { exact: true })
  const button = card.getByRole('button')
  const pick = async (from, to) => {
    await page.getByRole('main').getByRole('button', { name: 'Last ' + from + ' days', exact: true }).first().click()
    await page.locator('.ui-popover-menu').getByRole('button', { name: 'Last ' + to + ' days', exact: true }).click()
  }
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const started = async n => {
    let timer
    try {
      return await Promise.race([controls[n].started.wait, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(test + ': missing evidence read ' + n)), 12000)
      })])
    } finally { clearTimeout(timer) }
  }
  const release = async n => {
    const req = await started(n)
    const res = page.waitForResponse(r => r.request() === req)
    controls[n].release.open()
    assert.equal(await (await res).finished(), null)
    await settle()
  }
  try {
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(() => {
      if (window !== window.top) return
      localStorage.setItem('token', 'fixture-token')
      localStorage.setItem('locale', 'en-US')
      window.EventSource = class { addEventListener() {} close() {} }
      new MutationObserver(rs => {
        for (const r of rs) for (const n of r.addedNodes) if (n instanceof HTMLIFrameElement && n.style.left === '-100000px') {
          window.printEvidence = n.contentDocument?.querySelector('#export-evidence')?.textContent
        }
      }).observe(document, { childList: true, subtree: true })
    })
    await page.routeWebSocket('**/*', ws => ws.close())
    await page.route('**/*', async rt => {
      const req = rt.request(), u = new URL(req.url()), k = u.pathname
      if (u.origin !== origin) return rt.abort()
      // Student analytics uses this read-only dashboard query (not evidence generation).
      if (student && req.method() === 'POST' && k === '/api/ability/student/dimension-insights') {
        assert.equal(String(req.postDataJSON().courseId), '70')
        return rt.fulfill({ json: { code: 200, data: { items: [] } } })
      }
      if (req.method() !== 'GET') { writes.push(k); return rt.abort() }
      if (!k.startsWith('/api/')) {
        const f = path.resolve(dist, path.extname(k) ? '.' + k : 'index.html')
        return f.startsWith(dist + path.sep) ? rt.fulfill({ path: f }) : rt.abort()
      }
      const ok = data => rt.fulfill({ json: { code: 200, data } })
      if (k === '/api/behavior/summary') {
        const q = Object.fromEntries(u.searchParams), n = reads.push(q)
        assert.ok(n <= 3, 'unexpected additional summary read')
        controls[n].started.open(req)
        const holdFirst = ['late', 'older-error', 'pending', 'aba', 'student-late'].includes(test)
        if ((n === 1 && holdFirst) || (n === 2 && ['back','pending','error-retry'].includes(test))) await controls[n].release.wait
        if ((n === 1 && test === 'older-error') || (n === 2 && ['error-retry','refresh-error'].includes(test))) {
          return rt.fulfill({ status: 503, json: { message: 'Fixture window offline' } })
        }
        return ok({ activityStats: { ai: { questionCount: n + 4 } }, evidenceItems: [{ title: mark(n), evidenceId: 'F-' + n }] })
      }
      const profile = { id: 42, nickname: 'Demo learner' }, courses = [{ id: '70', title: 'Course 70' }]
      if (k === '/api/users/profile') return ok({ id: student ? 42 : 9, username: 'Fixture', role })
      if (k === '/api/students/my-courses/paged') return ok({ items: courses, total: 1 })
      if (k === '/api/students/analysis') return ok({ kpi: { avgScore: 80 } })
      if (k === '/api/ability/student/radar') return ok({ dimensions: [], studentScores: [], classAvgScores: [] })
      if (student) return ok(/unread.*count/i.test(k) ? 0 : k.endsWith('/page') || k.endsWith('/assignments') ? { items: [], total: 0 } : [])
      if (k === '/api/teachers/students/42') return ok(profile)
      if (k === '/api/teachers/students/42/courses') return ok(courses)
      if (k === '/api/admin/people/students/42') return ok({ student: profile, courses, recentEvents: [] })
      if (k === '/api/teachers/students/42/activity') return ok({ recentEvents: [] })
      return ok(/unread.*count/i.test(k) ? 0 : k.endsWith('/history') || k.endsWith('/page') ? { items: [], total: 0 } : {})
    })
    const initialReport = student && page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/report/latest-by-context'))
    await page.goto(origin + (student ? '/student/analysis' : '/' + role.toLowerCase() + '/students/42?courseId=70'), { waitUntil: 'domcontentloaded' })
    if (student) {
      await (await initialReport).finished()
      await page.getByRole('button', { name: 'Course 70', exact: true }).first().waitFor()
      await page.locator('main .perf-section--medium').nth(2).scrollIntoViewIfNeeded()
    }
    await card.waitFor(); await started(1)
    if (['back', 'error-retry', 'refresh-error'].includes(test)) await row(1).waitFor()
    if (test === 'refresh-error') await button.click()
    else await pick(student ? 30 : 7, student ? 7 : 30)
    await started(2)
    if (student || test === 'late' || test === 'older-error') {
      await row(2).waitFor(); await release(1)
      await row(!after && test !== 'older-error' ? 1 : 2).waitFor()
      assert.equal(await card.getByText('Fixture window offline', { exact: true }).count(), !after && test === 'older-error' ? 1 : 0)
    } else if (test === 'aba') {
      await row(2).waitFor(); await pick(30, 7); await row(3).waitFor()
      await release(1); await row(after ? 3 : 1).waitFor()
    } else if (test === 'pending') {
      await release(1)
      assert.equal(await button.isDisabled(), after)
      assert.equal(await row(1).count(), after ? 0 : 1)
      await release(2); await row(2).waitFor()
    } else if (test === 'back') {
      await pick(30, 7)
      if (after) { await row(1).waitFor(); assert.equal(await button.isDisabled(), false) }
      await release(2); await row(after ? 1 : 2).waitFor()
    } else {
      if (test === 'error-retry') {
        // Exercise the parent consumer while the new summary is unresolved, not merely the child DOM.
        const done = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Export Report', exact: true }).click()
        assert.equal(await (await done).failure(), null)
        const print = await page.evaluate(() => window.printEvidence)
        assert.ok(typeof print === 'string')
        assert.equal(print.includes(mark(1)), !after)
        assert.equal(print.includes('No behavior evidence.'), after)
        await release(2)
      }
      await card.getByText('Fixture window offline', { exact: true }).waitFor()
      const keep = test === 'refresh-error' || !after
      assert.equal(await row(1).count(), keep ? 1 : 0)
      assert.equal(await card.getByText('AI Q&A', { exact: true }).count(), keep ? 1 : 0)
      await button.click(); await row(3).waitFor()
      assert.equal(await card.getByText('Fixture window offline', { exact: true }).count(), 0)
    }
    const ranges = student ? ['30d', '7d'] : test === 'aba' ? ['7d','30d','7d'] : test === 'refresh-error' ? ['7d','7d','7d'] : test === 'error-retry' ? ['7d','30d','30d'] : ['7d','30d']
    assert.deepEqual(reads, ranges.map(range => ({ studentId: '42', courseId: '70', range })))
    assert.deepEqual(writes, []); assert.deepEqual(errors, [])
    console.log(JSON.stringify({ mode, test, role, ranges }))
  } finally { for (const g of controls) g.release.open(); await ctx.close() }
}
;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true })
  try { for (const name of (selected.length ? selected : cases)) await run(browser, name) }
  finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
