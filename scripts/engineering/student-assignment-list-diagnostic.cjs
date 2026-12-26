// Local, read-only: node student-assignment-list-diagnostic.cjs <dist> before|after
// Playwright 1.65.2 + @sparticuz/chromium 158.0.1. All traffic intercepted.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const dist = path.resolve(process.argv[2])
assert(['before', 'after'].includes(process.argv[3]))
const before = process.argv[3] === 'before'
const origin = 'http://127.0.0.1:39827'

async function main() {
  const bin = (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch({ executablePath: await bin.executablePath(), args: bin.args, headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(24000)
  const errors = [], lists = [], subs = [], holds = []
  const root = page.locator('main.flex-1')
  const visible = text => root.getByText(text, { exact: true }).first().waitFor()
  const spinner = root.locator('[role=status] .loading-spinner')
  const search = q => root.locator('input.search-field').fill(q)
  const toggle = () => root.locator('.ui-filter-bar button[aria-pressed]').click()
  const next = () => root.locator('.pg-btn').nth(2).click()
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const open = course => page.goto(origin + '/student/assignments' + (course ? '?courseId=101' : ''), { waitUntil: 'domcontentloaded' })
  const check = (name, actual, expected) => {
    assert.deepEqual(actual, expected, name)
    assert.deepEqual(errors, [])
    console.log('PASS', name, JSON.stringify(actual))
  }
  const until = async (fn, what) => {
    for (let i = 0; i < 400; i++) {
      if (fn()) return
      await page.waitForTimeout(50)
    }
    throw Error('Missing ' + what)
  }
  function hold(key, fail = false) {
    const gate = { key, fail }
    gate.promise = new Promise(resolve => { gate.release = resolve })
    holds.push(gate)
    const seen = () => until(() => gate.request, key)
    return { seen, async send() {
      await seen()
      const response = page.waitForResponse(r => r.request() === gate.request)
      gate.release()
      await (await response).finished()
      await settle()
    } }
  }
  const count = id => subs.filter(i => i === id).length
  const fixtures = { Old: 701, Fresh: 702, LateError: 703, New: 704, A: 705, B: 706, Row1: 707, Row2: 708,
    BusyOld: 709, BusyNew: 710, Retry: 711, LateBadge: 712, Current: 713, Empty: 715 }
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.addInitScript(host => {
      if (location.origin !== host) return
      localStorage.setItem('locale', 'zh-CN')
      localStorage.setItem('token', 'fixture-only')
      window.EventSource = class { addEventListener() {} close() {} }
    }, origin)
    await page.routeWebSocket('**/*', ws => ws.close())
    await page.route('**/*', async route => {
      const req = route.request()
      const { origin: host, pathname, searchParams } = new URL(req.url())
      if (host !== origin) return route.abort()
      if (!pathname.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html')
        return file.startsWith(dist + path.sep) ? route.fulfill({ path: file }).catch(() => route.abort()) : route.abort()
      }
      const ok = data => route.fulfill({ json: { code: 200, data } })
      if (req.method() !== 'GET') {
        errors.push('unexpected ' + req.method() + ' ' + pathname)
        return route.abort()
      }
      const gateFor = async key => {
        const gate = holds.find(g => g.key === key && !g.request)
        if (gate) { gate.request = req; await gate.promise }
        return gate
      }
      if (pathname === '/api/users/profile') return ok({ id: '12', username: 'FixtureStudent', role: 'STUDENT' })
      if (pathname === '/api/students/my-courses/paged' && searchParams.get('size') === '200') {
        await gateFor('options')
        return ok({ items: [{ id: 101, title: 'Class 101' }, { id: 102, title: 'Class 102' }], total: 2 })
      }
      if (pathname === '/api/students/assignments') {
        const params = Object.fromEntries(searchParams)
        lists.push(params)
        const { q, page: p, size, onlyPending, courseId } = params
        const gate = await gateFor('list:' + (q || ''))
        if (gate?.fail) return route.fulfill({ status: 503, json: { message: 'failed-' + q } })
        const total = q === 'Empty' ? 0 : q ? (gate || q === 'Row1' || q === 'LateBadge' ? 45 : 17) : 23
        const start = (Number(p) - 1) * Number(size)
        const label = q ? (q + (gate ? '-held' : '')) : (courseId || 'all') + '-' + onlyPending + '-' + size
        const items = Array.from({ length: q ? Math.min(1, total) : Math.min(total - start, Number(size)) }, (_, i) => ({
          id: fixtures[q] || start + i + (onlyPending === 'true' ? 201 : 1),
          title: label + ':' + (start + i + 1), status: 'published', courseTitle: 'Fixture course'
        }))
        return ok({ items, total, totalPages: Math.ceil(total / Number(size)) })
      }
      const m = pathname.match(/^\/api\/assignments\/(\d+)\/submission$/)
      if (m) {
        const id = Number(m[1])
        subs.push(id)
        await gateFor('badge:' + id + ':' + count(id))
        return ok(id === 1 ? { status: 'graded', content: 'fixture' } : id === 2 ? { status: 'submitted', submittedAt: '2026-01-01' } : null)
      }
      return ok(/unread.*count/i.test(pathname) ? 0 : [])
    })
    const offset = () => [lists.length, subs.length]
    async function loaded(mark, courseId, p, only, size, n) {
      const start = (p - 1) * size
      const label = (courseId || 'all') + '-' + only + '-' + size + ':' + (start + 1)
      const args = {page: String(p), size: String(size), includeHistory: 'true', onlyPending: String(only), excludeCourseBound: 'true'}
      if (courseId) args.courseId = String(courseId)
      await visible(label)
      await visible('共 23 条')
      await until(() => subs.length >= mark[1] + n * 2 * size, 'badge reads ' + label)
      await spinner.waitFor({ state: 'hidden' })
      await settle()
      const requests = lists.slice(mark[0])
      for (const req of requests) assert.deepEqual(req, args)
      const reads = subs.slice(mark[1]).sort((a, b) => a - b)
      const ids = Array.from({length: size}, (_, i) => start + i + (only ? 201 : 1))
      assert.deepEqual(reads, ids.flatMap(id => Array(n * 2).fill(id)))
      check(label + ' [page,list,badges]', [await root.locator('.pg-current').innerText(), requests.length, reads.length],
        [String(p), n, size * 2 * n])
    }
    const ready = async (text, total = 17) => {
      await visible(text + ':1')
      await visible('共 ' + total + ' 条')
      await spinner.waitFor({ state: 'hidden' })
    }
    const scenario = async q => { await search(q); await ready(q) }
    let mark = offset()
    const options = hold('options')
    await open(true)
    await options.seen()
    await loaded(mark, 101, 1, false, 10, 1)
    await options.send()
    await visible('Class 101')
    await loaded(mark, 101, 1, false, 10, before ? 2 : 1)
    await visible('查看评分')
    await visible('查看')
    await visible('提交')
    mark = offset()
    await next()
    await loaded(mark, 101, 2, false, 10, 1)
    mark = offset()
    await toggle()
    await loaded(mark, 101, 1, true, 10, before ? 2 : 1)
    mark = offset()
    await toggle()
    await loaded(mark, 101, 1, false, 10, 1)
    mark = offset()
    await next()
    await loaded(mark, 101, 2, false, 10, 1)
    mark = offset()
    await root.getByRole('button', { name: '10', exact: true }).click()
    await page.locator('.ui-popover-menu').getByText('20', { exact: true }).click()
    await loaded(mark, 101, 1, false, 20, 1)
    mark = offset()
    await root.getByRole('button', { name: 'Class 101', exact: true }).click()
    await page.locator('.ui-popover-menu').getByText('Class 102', { exact: true }).click()
    await loaded(mark, 102, 1, false, 20, 1)

    mark = offset()
    await open(false)
    await loaded(mark, null, 1, false, 10, 1)
    const old = hold('list:Old')
    await search('Old')
    await old.seen()
    await scenario('Fresh')
    await old.send()
    if (before) await ready('Old-held', 45)
    else await ready('Fresh')
    check('late old list: obsolete badges and pages', [count(701), await root.locator('.pg-current + span + span').innerText()], before ? [2, '5'] : [0, '2'])

    const stale = hold('list:LateError', true)
    await search('LateError')
    await stale.seen()
    await scenario('New')
    await stale.send()
    if (before) await visible('failed-LateError')
    check('late failure', await root.locator('[role=alert]').count(), before ? 1 : 0)

    const a = hold('list:A')
    await search('A')
    await a.seen()
    await scenario('B')
    await scenario('A')
    await a.send()
    await ready(before ? 'A-held' : 'A', before ? 45 : 17)
    check('A-B-A badge reads', count(705), before ? 4 : 2)

    const first = hold('badge:707:1')
    await search('Row1')
    await first.seen()
    await scenario('Row2')
    await first.send()
    await ready(before ? 'Row1' : 'Row2', before ? 45 : 17)
    check('old first badge pass', count(707), before ? 2 : 1)

    const second = hold('badge:712:2')
    await search('LateBadge')
    await second.seen()
    await scenario('Current')
    await second.send()
    await ready('Current', before ? 45 : 17)
    check('late second badge pass: pages', await root.locator('.pg-current + span + span').innerText(), before ? '5' : '2')

    const obsolete = hold('list:BusyOld', true)
    const current = hold('list:BusyNew')
    await search('BusyOld')
    await obsolete.seen()
    await search('BusyNew')
    await current.seen()
    await obsolete.send()
    if (before) await visible('failed-BusyOld')
    check('busy while latest pending', await spinner.count(), before ? 0 : 1)
    await current.send()
    await ready('BusyNew-held', 45)

    const failure = hold('list:Retry', true)
    await search('Retry')
    await failure.send()
    await visible('failed-Retry')
    await root.locator('[role=alert] button').click()
    await ready('Retry')
    check('retry current 503', [lists.filter(x => x.q === 'Retry').length, count(711), await root.locator('[role=alert]').count()], [2, 2, 0])
    await search('Empty')
    await visible('暂无作业')
    check('empty result', [count(715), await root.locator('.pg-current + span + span').innerText()], [0, '1'])
    mark = offset()
    const delayed = hold('options')
    await open(false)
    await delayed.seen()
    await scenario('Fresh')
    await delayed.send()
    await visible('全部课程')
    if (before) {
      await until(() => subs.length === mark[1] + 4, 'late options refresh')
      await ready('Fresh')
    }
    await settle()
    check('search while waiting for options', [lists.length - mark[0], subs.length - mark[1]], before ? [2, 4] : [1, 2])

    mark = offset()
    const abandoned = hold('options')
    await open(false)
    await abandoned.seen()
    await page.getByRole('button', { name: '我的课程', exact: true }).click()
    await page.waitForURL(origin + '/student/courses')
    await settle()
    await abandoned.send()
    if (before) await until(() => subs.length === mark[1] + 20, 'unmounted list')
    await settle()
    check('unmount before options', [lists.length - mark[0], subs.length - mark[1]], before ? [1, 20] : [0, 0])
    assert.deepEqual(errors, [])
  } catch (error) {
    console.error('FAIL', page.url(), lists.slice(-3), subs.slice(-15), errors, (await root.innerText().catch(() => '')).slice(0, 500))
    throw error
  } finally {
    for (const gate of holds) gate.release()
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
