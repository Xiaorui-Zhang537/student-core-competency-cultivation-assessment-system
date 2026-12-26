// Usage: node student-detail-grade-order.cjs DIST before|after [case ...]
// Only normal synthetic reads from a single learner's two enrolled courses; no app backend.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]),
  mode = process.argv[3],
  after = mode === 'after'
assert.ok(['before', 'after'].includes(mode))
const origin = 'http://127.0.0.1:39765',
  gradesURL = '/api/grades/student/42/page'
const names = [
  'late-success',
  'admin-late-success',
  'late-error',
  'new-empty',
  'pending',
  'latest-error',
  'page-race',
  'aba',
  'pagination',
  'same-key-error',
  'unmount',
]
function gate() {
  let open
  const wait = new Promise((resolve) => {
    open = resolve
  })
  return { open, wait }
}
async function run(browser, name) {
  assert.ok(names.includes(name))
  const admin = name.startsWith('admin-'),
    base = admin ? '/admin' : '/teacher'
  const ctx = await browser.newContext({
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
    viewport: { width: 1440, height: 1000 },
  })
  const p = await ctx.newPage(),
    requests = [],
    errors = [],
    writes = [],
    gates = [],
    heldRequests = []
  p.setDefaultTimeout(18000)
  const pre = [
    'late-success',
    'admin-late-success',
    'late-error',
    'new-empty',
    'pending',
    'aba',
    'unmount',
  ].includes(name)
  const profile = { id: 42, nickname: 'Fixture learner', mbti: 'INTJ' }
  const courses = [70, 71].map((id) => ({ id: String(id), title: 'Fixture course ' + id, progress: id }))
  const marker = (n) => 'Fixture grade read ' + n
  const message = (n) => 'Fixture grade offline ' + n
  const scope = p
    .locator('.perf-section')
    .filter({ has: p.locator('.pg-current') })
    .last()
  const row = (n) => scope.locator('tbody').getByText(marker(n), { exact: true })
  const empty = scope.getByText('No grades yet.', { exact: true })
  const pager = scope.locator('.pg-current').locator('..')
  const pageLabel = async () => (await pager.innerText()).replace(/\s/g, '')
  const state = async () => ({
    rows: await scope
      .locator('tbody tr td:first-child')
      .allTextContents()
      .then((v) => v.map((s) => s.trim())),
    page: await pageLabel(),
  })
  const assertRow = async (i, page = '1/2') => {
    await row(i).waitFor()
    const total = requests[i - 1].courseId === '70' ? 32 : 15
    await scope.getByText(total + ' items', { exact: true }).waitFor()
    assert.deepEqual(await state(), { rows: [marker(i)], page })
  }
  const pick = async (from, to) => {
    await p
      .getByRole('main')
      .getByRole('button', { name: from === '' ? 'All courses' : 'Fixture course ' + from, exact: true })
      .first()
      .click()
    await p
      .locator('.ui-popover-menu')
      .getByRole('button', { name: 'Fixture course ' + to, exact: true })
      .click()
  }
  const settle = () =>
    p.evaluate(
      () =>
        new Promise((resolve) => {
          const timer = setTimeout(resolve, 400)
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              clearTimeout(timer)
              resolve()
            }),
          )
        }),
    )
  // Wait for a particular numbered request, not just a same-course URL.
  const until = async (n) => {
    for (let i = 0; i < 160 && requests.length < n; i++) await new Promise((r) => setTimeout(r, 40))
    assert.ok(requests.length >= n, 'missing grade read ' + n)
  }
  const release = async (n) => {
    await until(n)
    assert.ok(gates[n])
    const finished = p.waitForResponse((r) => r.request() === heldRequests[n])
    gates[n].open()
    assert.equal(await (await finished).finished(), null, 'held grade response did not finish')
    await settle()
  }
  try {
    p.on('pageerror', (e) => errors.push(e.message))
    await p.addInitScript(() => {
      localStorage.setItem('token', 'fixture-token')
      localStorage.setItem('locale', 'en-US')
      window.EventSource = class {
        addEventListener() {}
        close() {}
      }
    })
    await p.routeWebSocket('**/*', (ws) => ws.close())
    await p.route('**/*', async (rt) => {
      const req = rt.request(),
        u = new URL(req.url()),
        k = u.pathname
      if (req.method() !== 'GET') {
        writes.push([req.method(), k])
        return rt.abort()
      }
      if (u.origin !== origin) return rt.abort()
      if (!k.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(k) ? '.' + k : 'index.html')
        return file.startsWith(dist + path.sep) ? rt.fulfill({ path: file }) : rt.abort()
      }
      const ok = (data) => rt.fulfill({ json: { code: 200, data } })
      if (k === gradesURL) {
        const qp = Object.fromEntries(u.searchParams),
          n = requests.push(qp)
        assert.ok(['70', '71'].includes(qp.courseId))
        assert.deepEqual(Object.keys(qp).sort(), ['courseId', 'page', 'size'])
        const hold = (n === 1 && pre) || (n === 2 && (name === 'pending' || name === 'page-race'))
        if (hold) {
          heldRequests[n] = req
          gates[n] = gate()
          await gates[n].wait
        }
        if (
          (n === 1 && ['late-error', 'unmount'].includes(name)) ||
          (n === 2 && ['latest-error', 'same-key-error'].includes(name))
        ) {
          return rt.fulfill({ status: 503, json: { message: message(n) } })
        }
        const items =
          name === 'new-empty' && n === 2
            ? []
            : [
                {
                  id: String(n),
                  assignmentTitle: marker(n),
                  courseId: Number(qp.courseId),
                  courseTitle: 'Fixture course ' + qp.courseId,
                  score: 80,
                },
              ]
        const total = items.length ? (qp.courseId === '70' ? 32 : 15) : 0
        return ok(
          name === 'pagination'
            ? { content: items, totalElements: total }
            : { items, total, page: Number(qp.page), size: Number(qp.size) },
        )
      }
      if (k === '/api/users/profile') return ok({ id: 9, username: 'Fixture', role: admin ? 'ADMIN' : 'TEACHER' })
      if (k === '/api/teachers/students/42') return ok(profile)
      if (k === '/api/teachers/students/42/courses') return ok(courses)
      const recentEvents = [{ eventType: 'lesson', title: 'Fixture event', occurredAt: '2026-02-01T09:00:00' }]
      if (k === '/api/admin/people/students/42') return ok({ student: profile, courses, recentEvents })
      if (k === '/api/teachers/students/42/activity') return ok({ recentEvents })
      if (k.endsWith('/ability/radar'))
        return ok({ dimensions: ['A', 'B', 'C'], studentScores: [1, 2, 3], classAvgScores: [1, 2, 3] })
      return ok(/unread.*count/i.test(k) ? 0 : k.endsWith('/history') ? { items: [], total: 0 } : {})
    })
    await p.goto(origin + base + '/students/42?courseId=70', { waitUntil: 'domcontentloaded' })
    await until(1)
    if (!pre) await assertRow(1, '1/4')
    const first = admin ? '70' : ''
    const actual = []
    const secondPick = () => pick(first, '71')
    if (name === 'latest-error' || name === 'same-key-error') {
      const same = name === 'same-key-error'
      await pick(first, same ? '70' : '71')
      await p.locator('.toast-card').getByText(message(2), { exact: true }).waitFor()
      if (same || !after) await assertRow(1, '1/4')
      else {
        await empty.waitFor()
        assert.deepEqual(await state(), { rows: [], page: '1/1' })
      }
      actual.push(await state())
      await pick(same ? '70' : '71', same ? '70' : '71')
      await assertRow(3, same ? '1/4' : '1/2')
    } else if (name === 'unmount') {
      await p.evaluate(async () => {
        const r = document.querySelector('#app').__vue_app__.config.globalProperties.$router
        await r.push('/teacher/students')
      })
      await scope.waitFor({ state: 'detached' })
      await release(1)
      const notice = p.locator('.toast-card').getByText(message(1), { exact: true })
      if (!after) await notice.waitFor()
      assert.equal(await notice.count(), after ? 0 : 1)
      actual.push({ staleNotification: !!(await notice.count()) })
    } else if (name === 'pagination') {
      await scope.locator('button.pg-btn').nth(2).click()
      await assertRow(2, '2/4')
      await scope.getByRole('button', { name: '10', exact: true }).click()
      await p.locator('.ui-popover-menu').getByRole('button', { name: '20', exact: true }).click()
      await assertRow(3, '1/2')
      await secondPick()
      await assertRow(4, '1/1')
      actual.push(await state())
    } else if (name === 'page-race') {
      await scope.locator('button.pg-btn').nth(2).click()
      await until(2)
      await secondPick()
      await assertRow(3)
      await release(2)
      await assertRow(after ? 3 : 2, after ? '1/2' : '1/4')
      actual.push(await state())
    } else {
      await secondPick()
      await until(2)
      if (name === 'pending') {
        await release(1)
        if (after) {
          await scope.getByText('Loading grades...', { exact: true }).first().waitFor()
          assert.equal(await scope.locator('tbody tr').count(), 0)
          assert.ok(await scope.locator('button.pg-btn').nth(2).isDisabled())
        } else await assertRow(1, '1/4')
        actual.push({
          olderVisible: !!(await row(1).count()),
          nextDisabled: await scope.locator('button.pg-btn').nth(2).isDisabled(),
        })
        await release(2)
        await assertRow(2)
      } else {
        if (name === 'new-empty') {
          await empty.waitFor()
          assert.deepEqual(await state(), { rows: [], page: '1/1' })
        } else await assertRow(2)
        if (name === 'aba') {
          await pick('71', '70')
          await assertRow(3, '1/4')
        }
        await release(1)
        if (name === 'late-error') {
          await assertRow(2)
          const notice = p.locator('.toast-card').getByText(message(1), { exact: true })
          if (!after) await notice.waitFor()
          assert.equal(await notice.count(), after ? 0 : 1)
          actual.push({ staleNotification: !!(await notice.count()) })
        } else if (name === 'new-empty' && after) {
          await empty.waitFor()
          assert.deepEqual(await state(), { rows: [], page: '1/1' })
        } else if (name === 'aba') await assertRow(after ? 3 : 1, '1/4')
        else await assertRow(after ? 2 : 1, after ? '1/2' : '1/4')
        actual.push(await state())
      }
    }
    await p.waitForLoadState('networkidle')
    const triplets = requests.map((q) => [q.courseId, q.page, q.size].join('/'))
    const expect = ['70/1/10']
    if (name === 'pagination') expect.push('70/2/10', '70/1/20', '71/1/20')
    else if (name === 'page-race') expect.push('70/2/10', '71/1/10')
    else if (name === 'same-key-error') expect.push('70/1/10', '70/1/10')
    else if (name !== 'unmount') {
      expect.push('71/1/10')
      if (name === 'latest-error') expect.push('71/1/10')
      if (name === 'aba') expect.push('70/1/10')
    }
    assert.deepEqual(triplets, expect)
    assert.deepEqual(errors, [])
    assert.deepEqual(writes, [])
    console.log(JSON.stringify({ mode, name, actual, gradeReads: triplets, errors, writes }))
  } catch (error) {
    console.error('Grade fixture:', name, 'reads:', requests)
    throw error
  } finally {
    for (const g of gates) if (g) g.open()
    await ctx.close()
  }
}
;(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true })
  try {
    for (const c of process.argv.length > 4 ? process.argv.slice(4) : names) await run(b, c)
  } finally {
    await b.close()
  }
})().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
