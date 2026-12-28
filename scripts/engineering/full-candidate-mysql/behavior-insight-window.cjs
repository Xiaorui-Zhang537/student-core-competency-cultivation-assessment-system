// Actual app routes and UI, one fictional learner in one course. All HTTP requests
// (including explicitly clicked generation POSTs) are answered by browser fixtures.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir, mode, ...subset] = process.argv.slice(2)
assert.ok(['before', 'after'].includes(mode))
const after = mode === 'after', dist = path.resolve(dir), origin = 'http://127.0.0.1:39665'
const cases = ['late', 'older-error', 'pending', 'aba', 'cached-return', 'export', 'fallback',
  'student-late', 'student-cooldown', 'regenerate-error', 'generate-late', 'generate-error-pending', 'new-generate', 'generate-return', 'generated-while-away', 'generate-uncached-return']
const mark = n => 'Fixture insight ' + n
function gate() { let open; const wait = new Promise(r => { open = r }); return { open, wait } }

async function run(browser, test) {
  assert.ok(cases.includes(test))
  const student = test.startsWith('student-') || test === 'new-generate'
  const role = student ? 'STUDENT' : ['older-error', 'cached-return', 'regenerate-error'].includes(test) ? 'ADMIN' : 'TEACHER'
  const ctx = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  const page = await ctx.newPage(), ops = [], errors = [], unexpected = []
  const endpoint = '/api/' + (role === 'ADMIN' ? 'admin/' : '') + 'behavior/insights'
  const controls = Array.from({ length: 5 }, () => ({ arrived: gate(), reply: gate() }))
  const rangeA = student ? '30d' : '7d', rangeB = student ? '7d' : '30d'
  page.setDefaultTimeout(10000)
  const card = page.locator('.perf-section').filter({
    has: page.getByRole('heading', { name: 'Behavior Insight (AI Explain)', exact: true })
  })
  const row = n => card.getByText(mark(n), { exact: true })
  const button = card.getByRole('button', { name: /^(Re)?[Gg]enerate$/ })
  const pick = async (from, to) => {
    const label = k => 'Last ' + k.slice(0, -1) + ' days'
    await page.getByRole('main').getByRole('button', { name: label(from), exact: true }).first().click()
    await page.locator('.ui-popover-menu').getByRole('button', { name: label(to), exact: true }).click()
  }
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const start = async (n, range, force) => {
    let timer
    try {
      const { req, u } = await Promise.race([controls[n].arrived.wait, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(test + ': missing request ' + n)), 10000)
      })])
      const generating = force !== undefined
      assert.equal(req.method(), generating ? 'POST' : 'GET')
      assert.equal(u.pathname, endpoint + (generating ? '/generate' : ''))
      assert.deepEqual(Object.fromEntries(u.searchParams),
        { studentId: '42', courseId: '70', range, ...(generating ? { force: String(force) } : {}) })
      return req
    } finally { clearTimeout(timer) }
  }
  const release = async (n, extra = {}) => {
    const { req, u } = await controls[n].arrived.wait
    const response = page.waitForResponse(r => r.request() === req)
    const { fail, empty, ...metadata } = extra
    controls[n].reply.open(fail ? { status: 503, json: { message: 'Fixture insight offline' } } : { json: {
      code: 200, data: empty ? null : { explainScore: { text: mark(n) }, meta: { status: 'success' },
        extra: { reportContext: { range: u.searchParams.get('range') }, ...metadata } }
    } })
    assert.equal(await (await response).finished(), null)
    await settle()
  }
  const checkError = () => card.getByText('Fixture insight offline', { exact: true })
  const checkDisplayed = async n => {
    await row(n).waitFor()
    assert.equal(await card.getByText(/^Fixture insight [1-4]$/).count(), 1)
  }
  const printText = async () => {
    const download = page.waitForEvent('download', { timeout: 45000 })
    await page.getByRole('button', { name: 'Export Report', exact: true }).click()
    assert.equal(await (await download).failure(), null)
    const result = await page.evaluate(() => window.printInsight)
    assert.equal(typeof result, 'string'); return result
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
          window.printInsight = n.contentDocument?.querySelector('#export-insight')?.textContent
        }
      }).observe(document, { childList: true, subtree: true })
    })
    await page.routeWebSocket('**/*', ws => ws.close())
    await page.route('**/*', async rt => {
      const req = rt.request(), u = new URL(req.url()), k = u.pathname
      if (u.origin !== origin) return rt.abort()
      if (k === endpoint || k === endpoint + '/generate') {
        const n = ops.push(req.method() + ' ' + u.pathname)
        if (!controls[n]) { unexpected.push(k); return rt.abort() }
        controls[n].arrived.open({ req, u })
        const answer = await controls[n].reply.wait
        return answer ? rt.fulfill(answer) : rt.abort()
      }
      if (student && req.method() === 'POST' && k === '/api/ability/student/dimension-insights') {
        assert.equal(String(req.postDataJSON().courseId), '70')
        return rt.fulfill({ json: { code: 200, data: { items: [] } } })
      }
      if (req.method() !== 'GET' || k.includes('/behavior/insights')) { unexpected.push(k); return rt.abort() }
      if (!k.startsWith('/api/')) {
        const f = path.resolve(dist, path.extname(k) ? '.' + k : 'index.html')
        return f.startsWith(dist + path.sep) ? rt.fulfill({ path: f }) : rt.abort()
      }
      const ok = data => rt.fulfill({ json: { code: 200, data } })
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
      await page.locator('main .perf-section--medium').nth(1).scrollIntoViewIfNeeded()
    }
    await card.waitFor(); await start(1, rangeA)
    let count = 2
    if (['late', 'older-error', 'pending', 'aba', 'student-late'].includes(test)) {
      await pick(rangeA, rangeB); await start(2, rangeB)
      if (test === 'pending') {
        await release(1); assert.equal(await button.isDisabled(), after)
        assert.equal(await row(1).count(), after ? 0 : 1)
        await release(2); await checkDisplayed(2)
      } else if (test === 'aba') {
        count = 3
        await release(2); await checkDisplayed(2); await pick(rangeB, rangeA); await start(3, rangeA)
        await release(3); await checkDisplayed(3); await release(1); await checkDisplayed(after ? 3 : 1)
      } else {
        await release(2); await checkDisplayed(2); await release(1, { fail: test === 'older-error' })
        if (!after && test === 'older-error') { await checkError().waitFor(); assert.equal(await row(2).count(), 0) }
        else { await checkDisplayed(after ? 2 : 1); assert.equal(await checkError().count(), 0) }
      }
    } else if (['cached-return', 'export', 'fallback'].includes(test)) {
      await release(1); await checkDisplayed(1); await pick(rangeA, rangeB); await start(2, rangeB)
      if (test === 'cached-return') {
        await pick(rangeB, rangeA)
        if (after) { await checkDisplayed(1); assert.equal(await button.isDisabled(), false) }
        await release(2); await checkDisplayed(after ? 1 : 2)
      } else if (test === 'export') {
        const whilePending = await printText()
        assert.equal(whilePending.includes(mark(1)), !after)
        assert.equal(whilePending.includes('No insight.'), after)
        await release(2); await checkDisplayed(2)
        const fresh = await printText()
        assert.ok(fresh.includes(mark(2))); assert.ok(!fresh.includes(mark(1)))
      } else {
        await release(2, { reportContext: { range: rangeA }, notice: 'Fixture historical fallback' }); await checkDisplayed(2)
        await card.getByText('Fixture historical fallback', { exact: true }).waitFor()
        await card.getByText('You are viewing a historical insight, not a fresh result for the current filter window', { exact: true }).waitFor()
      }
    } else if (test === 'student-cooldown') {
      count = 1
      await release(1, { cooldown: { active: true } }); await checkDisplayed(1)
      assert.ok(await button.isDisabled()); await card.getByText(/Cooldown:/).waitFor()
    } else if (test === 'generate-uncached-return') {
      // No cached report: the first read failed. Return to the same explicitly
      // generated report rather than reading a pre-generation copy or posting twice.
      await release(1, { fail: true }); await checkError().waitFor(); await button.click()
      await start(2, rangeA, false); await pick(rangeA, rangeB); await start(3, rangeB)
      await pick(rangeB, rangeA)
      count = after ? 3 : 4
      if (!after) await start(4, rangeA)
      await release(3); assert.equal(await button.isDisabled(), after)
      if (!after) { await release(4); await checkDisplayed(4) }
      await release(2); await checkDisplayed(2)
      assert.ok(await button.isEnabled()); assert.equal(await checkError().count(), 0)
    } else if (test === 'new-generate') {
      await release(1, { empty: true }); await card.getByText(/No insight yet/).waitFor()
      let dialogs = 0
      page.on('dialog', async d => { dialogs++; await d.dismiss() })
      await button.click(); await start(2, rangeA, false); await release(2); await checkDisplayed(2)
      assert.equal(dialogs, 0)
    } else {
      await release(1, { cooldown: { active: true } }); await checkDisplayed(1)
      assert.ok(await button.isEnabled()); assert.equal(await button.innerText(), 'Regenerate')
      let dialogs = 0, confirm = false
      page.on('dialog', async d => { dialogs++; assert.equal(d.type(), 'confirm'); if (confirm) await d.accept(); else await d.dismiss() })
      await button.click(); await settle(); assert.equal(dialogs, 1); assert.equal(ops.length, 1)
      confirm = true
      await button.click(); await start(2, rangeA, true); assert.equal(dialogs, 2)
      if (test === 'regenerate-error') {
        await release(2, { fail: true }); await checkError().waitFor(); await checkDisplayed(1)
      } else {
        count = 3
        await pick(rangeA, rangeB); await start(3, rangeB)
        if (test === 'generate-return') {
          await pick(rangeB, rangeA); await release(3)
          assert.equal(await button.isDisabled(), after)
          assert.equal(await row(3).count(), after ? 0 : 1)
          await release(2); await checkDisplayed(2); assert.ok(await button.isEnabled())
        } else if (test === 'generated-while-away') {
          await release(2); assert.equal(await row(2).count(), after ? 0 : 1)
          assert.equal(await button.isDisabled(), after)
          await pick(rangeB, rangeA); await checkDisplayed(2); await release(3)
          await checkDisplayed(after ? 2 : 3); assert.ok(await button.isEnabled())
        } else if (test === 'generate-late') {
          await release(3); await checkDisplayed(3); await release(2); await checkDisplayed(after ? 3 : 2)
        } else {
          await release(2, { fail: true })
          assert.equal(await checkError().count(), after ? 0 : 1)
          assert.equal(await button.isDisabled(), after)
          await release(3); await checkDisplayed(3)
        }
      }
    }
    assert.equal(ops.length, count); assert.deepEqual(unexpected, []); assert.deepEqual(errors, [])
    console.log(JSON.stringify({ mode, test, role, ops }))
  } finally { for (const g of controls) g.reply.open(null); await ctx.close() }
}
;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true })
  try { for (const test of (subset.length ? subset : cases)) await run(browser, test) }
  finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
