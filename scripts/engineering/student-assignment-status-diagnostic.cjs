// Opt-in synthetic counterfactual diagnostic. emit writes only to stdout.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')
const [command, policy, target] = process.argv.slice(2)
assert(['baseline', 'retry', 'single'].includes(policy))
const baselineBlob = 'f924a3f8fd142faf7e81b5193a3ee0abf1a6315b'
function emit() {
  assert.notEqual(policy, 'baseline')
  let view = fs.readFileSync(target, 'utf8')
  const blob = crypto.createHash('sha1').update('blob ' + Buffer.byteLength(view) + '\0').update(view).digest('hex')
  assert.equal(blob, baselineBlob, 'expected the unchanged AssignmentsView.vue from the pinned frontend')
  const replace = (a, b) => {
    assert.equal(view.split(a).length, 2)
    view = view.replace(a, b)
  }
  const row = '    // 再次保证徽章数据完整（已提前拉取，这里冗余兜底）'
  const end = '    if (version !== listVersion) return\n    total.value = Number(res?.total ?? visible.length)'
  if (policy === 'retry') {
    const first = '      await Promise.allSettled(idsAll.map((id: string) => submissionStore.fetchSubmissionForAssignment(id)))'
    const ids = '      const ids: string[] = (visible || []).map((a: any) => String(a.id))'
    const before = '    const rawList = Array.isArray(items) ? items : (items.items || [])'
    replace(before, before + '\n    const succeeded = new Set<string>()')
    replace(first, [
      first.replace('await', 'const outcomes = await'),
      '      outcomes.forEach((outcome, i) => {',
      '        if (outcome.status === "fulfilled" && outcome.value === true) succeeded.add(idsAll[i])',
      '      })'
    ].join('\n'))
    replace(ids, ids + '.filter((id: string) => !succeeded.has(id))')
  } else {
    const start = view.indexOf(row)
    const finish = view.indexOf(end, start)
    assert(start > 0 && finish > start)
    view = view.slice(0, start) + view.slice(finish)
  }
  process.stdout.write(view)
}

if (command === 'emit') emit()

async function replay() {
  assert.equal(command, 'run')
  const { chromium } = require('playwright')
  const bin = (await import(require.resolve('@sparticuz/chromium'))).default
  const dist = path.resolve(target)
  assert(fs.existsSync(path.join(dist, 'index.html')))
  const origin = 'http://127.0.0.1:39827'
  const browser = await chromium.launch({ executablePath: await bin.executablePath(), args: bin.args, headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(15000)
  const root = page.locator('main.flex-1')
  const spinner = root.locator('[role=status] .loading-spinner')
  const errors = []
  const ids = Array.from({ length: 10 }, (_, i) => i + 1)
  const statusId = req => Number(new URL(req.url()).pathname.match(/^\/api\/assignments\/(\d+)\/submission$/)?.[1])
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const wait = async (fn, label) => {
    for (let i = 0; i < 200; i++) {
      if (fn()) return
      await page.waitForTimeout(50)
    }
    throw Error('missing: ' + label)
  }
  let cycle
  page.on('pageerror', err => errors.push(err.message))
  const done = (req, failed) => {
    const id = statusId(req)
    if (id && !cycle.released) cycle.finished.push(failed ? -id : id)
  }
  page.on('requestfinished', req => done(req, false))
  page.on('requestfailed', req => done(req, true))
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
      if (req.method() !== 'GET') {
        errors.push('unexpected ' + req.method() + ' ' + pathname)
        return route.abort()
      }
      if (!pathname.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html')
        return file.startsWith(dist + path.sep) ? route.fulfill({ path: file }).catch(() => route.abort()) : route.abort()
      }
      const ok = data => route.fulfill({ json: { code: 200, message: 'Success', data } })
      const c = cycle
      if (pathname === '/api/users/profile') return ok({ id: '12', username: 'FixtureStudent', role: 'STUDENT' })
      if (pathname === '/api/students/my-courses/paged') return ok({ items: [{ id: 101, title: 'Class 101' }], total: 1 })
      if (pathname === '/api/students/assignments') {
        c.list.push(Object.fromEntries(searchParams))
        const items = ids.map(id => ({
          id, title: 'Exercise ' + id, courseTitle: 'Class 101', dueDate: '2099-01-01T12:00:00',
          ...(id === 7 && c.broken ? { status: 'scheduled', publishAt: '2098-06-01T12:00:00' } : { status: 'published' })
        }))
        return ok({ items, total: items.length, totalPages: 1 })
      }
      const id = statusId(req)
      if (!id) return ok(/unread.*count/i.test(pathname) ? 0 : [])
      if (!ids.includes(id)) { errors.push('unexpected id: ' + id); return route.abort() }
      const calls = ++c.count[id - 1]
      if ((calls === 1) === c.released) errors.push('unexpected gate order for ' + id)
      if (id === 10 && calls === 1) await c.gate
      const record = status => ok({ id: 100 + id, assignmentId: id, studentId: 12, status,
        content: 'Synthetic answer', submittedAt: '2026-01-01T12:00:00' })
      if (id === 1) return record(c.updated ? 'graded' : 'submitted')
      if (id === 2) return c.updated ? record('submitted') : ok(null)
      if (id === 3) return c.updated ? record('submitted') : ok(undefined) // JSON omits the data key
      if (id === 5 && c.broken && calls === 1) return route.abort('connectionreset')
      if (id === 6 && c.broken && calls === 1) return route.fulfill({ status: 503, json: { message: 'fixture unavailable' } })
      if (id === 5 || id === 8) return record('graded')
      if (id === 6 || id === 9) return record('submitted')
      return ok(null)
    })
    const labels = { G: ['已评分', '查看评分'], S: ['已提交', '查看'], P: ['待提交', '提交'] }
    for (const name of ['stable', 'changed', 'recovery']) {
      const c = cycle = { list: [], count: ids.map(() => 0), finished: [], broken: name === 'recovery', released: false, updated: false }
      c.gate = new Promise(resolve => { c.release = resolve })
      await page.goto(origin + '/student/assignments', { waitUntil: 'domcontentloaded' })
      await wait(() => c.count[9] === 1 && c.finished.length >= 9, 'first nine completed requests and held tenth')
      await settle()
      assert.deepEqual(c.finished.sort((a, b) => Math.abs(a) - Math.abs(b)), ids.slice(0, 9).map(id => c.broken && id === 5 ? -5 : id))
      assert.deepEqual(c.count, ids.map(() => 1))
      assert.equal(await spinner.count(), 1)
      // Change only the response fixture while the last first-pass row is still held.
      c.updated = name === 'changed'
      c.released = true
      c.release()
      await root.getByText('共 10 条', { exact: true }).waitFor()
      await spinner.waitFor({ state: 'hidden' })
      await settle()
      const expected = ['S', 'P', 'P', 'P', 'G', 'S', c.broken ? '-' : 'P', 'G', 'S', 'P']
      if (c.updated && policy === 'baseline') expected.splice(0, 3, 'G', 'S', 'S')
      if (c.broken && policy === 'single') expected.splice(4, 2, 'P', 'P')
      const actual = []
      for (const id of ids) {
        const card = root.locator('main').filter({ has: page.getByText('Exercise ' + id, { exact: true }) })
        if (id === 7 && c.broken) {
          assert.equal(await card.count(), 0)
          actual.push('-')
          continue
        }
        assert.equal(await card.count(), 1)
        const button = (await card.locator('button').innerText()).trim()
        const code = Object.keys(labels).find(k => labels[k][1] === button)
        assert(code, 'unrecognized button: ' + button)
        assert(await card.getByText(labels[code][0], { exact: true }).isVisible(), 'badge/button mismatch for ' + id)
        actual.push(code)
      }
      assert.deepEqual(c.list, [{ page: '1', size: '10', includeHistory: 'true', onlyPending: 'false', excludeCourseBound: 'true' }])
      assert.deepEqual(actual, expected)
      assert.deepEqual(c.count, ids.map(id => {
        if (c.broken && id === 7) return 1
        if (policy === 'baseline') return 2
        return policy === 'retry' && c.broken && (id === 5 || id === 6) ? 2 : 1
      }))
      assert.deepEqual(errors, [])
      console.log('PASS', policy, name, 'list', c.list.length, 'status', c.count.reduce((a, b) => a + b, 0),
        'byId', c.count.join(''), 'buttons', actual.join(''))
    }
  } catch (error) {
    console.error('FAIL', policy, cycle?.count, cycle?.finished, errors, (await root.innerText().catch(() => '')).slice(0, 550))
    throw error
  } finally {
    cycle?.release()
    await browser.close()
  }
}
if (command !== 'emit') replay().catch(err => { console.error(err); process.exitCode = 1 })
