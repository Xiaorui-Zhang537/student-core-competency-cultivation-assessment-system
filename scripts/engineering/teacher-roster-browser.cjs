// node teacher-roster-browser.cjs frontend/dist [state-before|state-fixed|fallback-before|fallback-fixed]
// Optional filter-before|filter-fixed [--smoke] counts full-roster filter results in the UI.
// Optional state modes isolate first load, failed statistics and measured zeros.
// Fully intercepted synthetic UI including reminder success/failure. No server or accounts.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fixture = require('./teacher-roster.cjs')
const dist = path.resolve(process.argv[2])
const origin = 'http://127.0.0.1:39839'
const stateMode = process.argv[3]
const fallback = ['fallback-before', 'fallback-fixed'].includes(stateMode)
const filterProbe = ['filter-before', 'filter-fixed'].includes(stateMode)
if (stateMode) assert.ok(filterProbe || fallback || ['state-before', 'state-fixed'].includes(stateMode))
const fixed = stateMode === 'state-fixed'
const base = '/assignments/71'
const reads = ['submissions', 'stats', 'roster', 'grades']
const api = {
  [base]: 'assignment', [base + '/submissions']: 'submissions', [base + '/submission-stats']: 'stats',
  '/courses/51/students': 'roster', '/grades/assignment/71/page': 'grades', [base + '/remind-unsubmitted']: 'reminder'
}
const labels = { submitted: '已提交', graded: '已评分', returned: '已退回', unsubmitted: '未提交', all: '全部' }
async function main() {
  const bin = process.env.CHROMIUM_EXECUTABLE ? null : (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || await bin.executablePath(),
    args: bin ? bin.args : ['--no-sandbox', '--disable-dev-shm-usage'], headless: true
  })
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(45000)
  const root = page.locator('main.flex-1')
  const rows = root.locator('div.pr-40')
  const reminder = root.getByRole('button', { name: '提醒未提交' })
  const errors = [], gates = new Map()
  let data, calls, fail
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const until = async fn => {
    for (let i = 0; i < 1100; i++) {
      if (await fn()) return
      await page.waitForTimeout(40)
    }
    throw Error('Condition not reached')
  }
  function hold(keys) {
    for (const key of keys) {
      const gate = {}
      gate.promise = new Promise(resolve => { gate.release = resolve })
      gates.set(key, gate)
    }
  }
  async function release(key) {
    const gate = gates.get(key)
    await until(() => gate.request)
    const response = page.waitForResponse(r => r.request() === gate.request)
    gate.release()
    const res = await response
    await res.finished()
    assert.equal(res.status(), gate.status)
    gates.delete(key)
    await settle()
  }
  async function open(n, failures = [], pastDue = false, checkPending = false, adjust = () => {}) {
    calls = []
    data = fixture(n)
    adjust(data)
    if (pastDue) data.assignment.dueDate = '2000-01-01T00:00:00'
    fail = failures
    await page.goto(origin + '/teacher' + base + '/submissions', { waitUntil: 'domcontentloaded' })
    if (gates.has('assignment')) {
      await until(() => gates.get('assignment').request)
      await settle()
      assert.deepEqual(calls, ['assignment'])
      if (checkPending) {
        await root.getByText(fixed ? '正在加载...' : '暂无提交', {exact:true}).waitFor()
        assert.equal(await root.getByText(fixed ? '暂无提交' : '正在加载...', {exact:true}).count(), 0)
        await noStats()
        assert.ok(await reminder.isDisabled())
        console.log('PASS metadata pending', calls.slice(), fixed ? 'loading + unknown' : 'empty + zeros')
      }
      await release('assignment')
    }
    await until(() => calls.length >= 5)
    assert.equal(calls[0], 'assignment')
    four(1)
  }
  function four(start) {
    assert.deepEqual(calls.slice(start).sort(), [...reads].sort())
  }
  async function check(expected, current = 1, size = 10) {
    const visible = expected.slice((current - 1) * size, current * size)
    if (expected.length) await root.getByText('共 ' + expected.length + ' 条', { exact: true }).waitFor()
    else await root.getByText('暂无提交', { exact: true }).waitFor()
    await settle()
    assert.equal(await root.locator('.pg-current').innerText(), String(current))
    assert.equal(await root.locator('.pg-current + span + span').innerText(), String(Math.max(1, Math.ceil(expected.length / size))))
    const actual = await rows.evaluateAll(nodes => nodes.map(el => [
      el.querySelector('.font-medium').innerText,
      el.querySelector('span.glass-ultraThin').innerText,
      el.innerText.includes('迟交')
    ]))
    assert.deepEqual(actual, visible.map(([name, status, late]) => [name, labels[status], late]))
    assert.deepEqual(errors, [])
  }
  async function choose(i, text) {
    await root.locator('button.ui-pill--select').nth(i).click()
    await page.locator('.ui-popover-menu').getByRole('button', { name: text, exact: true }).click()
  }
  const nav = i => root.locator('button.pg-btn').nth(i).click()
  async function summary({ totalEnrolled, submittedCount, unsubmittedCount }) {
    const text = await root.innerText()
    for (const part of ['总人数: ' + totalEnrolled, '已提交: ' + submittedCount, '未提交: ' + unsubmittedCount]) {
      assert.ok(text.split('\n').map(s => s.trim()).includes(part), 'missing summary ' + part)
    }
  }
  async function noStats() {
    const z = fixed ? '—' : '0'
    await summary({totalEnrolled:z,submittedCount:z,unsubmittedCount:z})
  }
  page.on('pageerror', e => errors.push(e.message))
  try {
    if (filterProbe) await page.addInitScript(() => {
      const original = Array.prototype.filter
      window.rosterFilterTrace = []
      Array.prototype.filter = function(callback, thisArg) {
        const result = original.call(this, callback, thisArg)
        const sample = this[0]
        if (sample && typeof sample._searchKey === 'string' && typeof sample.key === 'string' &&
            typeof sample.studentId === 'string' && typeof sample.status === 'string') {
          window.rosterFilterTrace.push([this.length, result.length])
        }
        return result
      }
    })
    await page.addInitScript(host => {
      if (location.origin !== host) return
      localStorage.setItem('locale', 'zh-CN')
      localStorage.setItem('token', 'fixture-only')
      window.EventSource = class { addEventListener() {} close() {} }
    }, origin)
    await page.routeWebSocket('**/*', ws => ws.close())
    await page.route('**/*', async route => {
      const req = route.request()
      const { origin: host, pathname: p, searchParams } = new URL(req.url())
      if (host !== origin) return route.abort()
      const key = api[p.slice(4)]
      if (req.method() !== (key === 'reminder' ? 'POST' : 'GET')) {
        errors.push(req.method() + ' ' + p)
        return route.abort()
      }
      if (!p.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(p) ? '.' + p : 'index.html')
        return file.startsWith(dist + path.sep) ? route.fulfill({ path: file }).catch(() => route.abort()) : route.abort()
      }
      const ok = payload => route.fulfill({ json: { code: 200, message: 'Success', data: payload } })
      if (p === '/api/users/profile') return ok({ id: '12', username: 'SyntheticTeacher', role: 'TEACHER' })
      if (!key) {
        if (/^\/api\/(assignments|courses|grades|submissions)\//.test(p)) errors.push(p)
        return ok(/unread.*count/i.test(p) ? 0 : [])
      }
      calls.push(key)
      if (['submissions', 'roster', 'grades'].includes(key)) {
        assert.deepEqual(Object.fromEntries(searchParams), { page: '1', size: '1000' })
      }
      const payload = key === 'reminder' ? { sent: 1 } : data[key]
      const status = fail.includes(key) ? 503 : 200
      const gate = gates.get(key)
      if (gate && !gate.request) {
        Object.assign(gate, { request: req, status })
        await gate.promise
      }
      return status === 200 ? ok(payload) : route.fulfill({ status, json: { message: 'Fixture unavailable' } })
    })
    if (filterProbe) {
      const before = stateMode === 'filter-before'
      const trace = () => page.evaluate(() => window.rosterFilterTrace.splice(0))
      for (const n of (process.argv.includes('--smoke') ? [200] : [200, 501])) {
        await open(n)
        const all = data.expected
        const search = root.getByPlaceholder('搜索学生姓名')
        async function verifyFilter(tag, expected, active) {
          await check(expected)
          const got = await trace()
          const want = active || before ? [[n, expected.length]] : []
          assert.deepEqual(got, want, tag)
          console.log('PASS', tag, n, JSON.stringify(got))
        }
        await verifyFilter('initial', all, false)
        await nav(2); await check(all, 2)
        assert.deepEqual(await trace(), [], 'pagination should reuse computed rows')
        const graded = all.filter(r => r[1] === 'graded')
        await choose(0, labels.graded)
        await verifyFilter('graded', graded, true)
        await choose(0, labels.all)
        await verifyFilter('clear-status', all, false)
        const match = n === 200 ? all[2] : all.at(-1)
        const name = match[0]
        await search.fill('  ' + name.toUpperCase() + ' ')
        await verifyFilter('search', [match], true)
        await choose(0, labels.graded)
        await verifyFilter('combined', graded.filter(r => r[0] === name), true)
        await search.fill('   ')
        await verifyFilter('clear-keyword-with-status', graded, true)
        await choose(0, labels.all)
        await verifyFilter('clear-both', all, false)
        four(1)
      }
      assert.deepEqual(errors, [])
      return
    }
    if (fallback) {
      const corrected = stateMode === 'fallback-fixed'
      // One grade-only non-roster student must not gain a row. A duplicate
      // submission must still use the last API row, not the grade record ID.
      const variants = d => {
        d.grades.items.push({studentId:1001,status:'draft'})
        d.submissions.items.find(s=>s.studentId===1006).status = 'returned'
        d.submissions.items.unshift({id:9999,studentId:1005,studentName:'Older attempt',status:'submitted'})
      }
      const absent = (withGrades=true) => [
        ['Alias 1','submitted',false], ['Alias 3',withGrades&&corrected?'graded':'submitted',false],
        ['Alias 4',withGrades&&corrected?'returned':'submitted',false],
        ['Alias 5',withGrades&&corrected?'unsubmitted':'submitted',false],
        ['Alias 6',withGrades&&corrected?'submitted':'returned',false], ['Alias 10','submitted',true]
      ]
      await open(10,[],false,false,variants)
      await check(data.expected); four(1)
      console.log('PASS matched roster statuses, resubmit, draft and grade-only control')

      await open(10,[],false,false,d=>{variants(d); d.roster.items=d.roster.items.filter(u=>[1002,1003,1007].includes(u.id))})
      const mixed = [...[1,2,6].map(i=>data.expected[i]), ...absent().filter(r=>r[0]!=='Alias 3')]
      await check(mixed); await summary(data.stats); four(1)
      console.log('PASS successful partial roster keeps matched and fallback names, status and membership')

      await open(10,['roster'],false,false,variants)
      const fallbackRows = absent()
      await check(fallbackRows); await summary(data.stats)
      for (const st of ['graded','unsubmitted','submitted']) {
        await choose(0,labels[st])
        await check(fallbackRows.filter(r=>r[1]===st || (st==='submitted'&&r[1]==='returned')))
      }
      await choose(0,labels.all)
      const search=root.getByPlaceholder('搜索学生姓名')
      await search.fill('Alias 5'); await check(fallbackRows.filter(r=>r[0]==='Alias 5'))
      four(1); console.log('PASS failed roster displays six submission-only rows, status filters and alias search')

      await open(10,['roster','grades'],false,false,variants)
      await check(absent(false)); four(1)
      console.log('PASS unavailable grades preserve submission status; grade-only remains absent')

      await open(10,['roster'],false,false,variants)
      await check(fallbackRows)
      const target=rows.filter({hasText:'Alias 5'}).locator('..').getByRole('button')
      await Promise.all([page.waitForURL('**/teacher/assignments/71/submissions/2005/grade'),target.click()])
      console.log('PASS correction retains grading URL for the actual submission (not the discarded attempt)')
      return
    }
    if (stateMode) {
      hold(['assignment','stats'])
      await open(10, [], false, true)
      await root.getByText('正在加载...', {exact:true}).waitFor()
      await noStats(); assert.ok(await reminder.isDisabled())
      await release('stats'); await check(data.expected); await summary(data.stats); assert.ok(await reminder.isEnabled())
      four(1); console.log('PASS slow stats then valid 10/6/4')

      await open(10,['stats']); await check(data.expected); await noStats(); assert.ok(await reminder.isDisabled())
      four(1); console.log('PASS isolated stats failure + ten synthetic rows')

      await open(0); await check([]); await summary(data.stats); assert.ok(await reminder.isDisabled())
      four(1); console.log('PASS measured empty still zero')

      await open(10,['submissions'])
      const retry = root.getByRole('button',{name:'重试'})
      await retry.waitFor(); await noStats(); assert.ok(await reminder.isDisabled())
      fail=[]; await retry.click(); await check(data.expected); await summary(data.stats)
      four(5); assert.ok(await reminder.isEnabled()); console.log('PASS failed main read retry')

      const previous=data.stats; fail=['stats']; data.roster.items[0].name=data.expected[0][0]='Changed learner'
      await reminder.click(); await until(()=>calls.length===14); await check(data.expected)
      await summary(previous); assert.ok(await reminder.isEnabled()); assert.equal(calls[9],'reminder'); four(10)
      console.log('PASS validated snapshot retained after refresh failure')
      assert.deepEqual(errors,[])
      return
    }
    for (const n of [200, 501]) {
      hold(['assignment', ...reads])
      await open(n)
      const order = n === 200 ? ['stats', 'submissions', 'grades', 'roster'] : ['roster', 'grades', 'stats', 'submissions']
      for (const key of order) {
        assert.equal(await rows.count(), 0)
        await release(key)
      }
      const all = data.expected
      await check(all)
      await summary(data.stats)
      assert.ok(await reminder.isEnabled())
      await nav(2)
      await check(all, 2)
      await nav(3)
      await check(all, Math.ceil(n / 10))
      await choose(1, '20')
      await check(all, 1, 20)
      await choose(1, '50')
      for (let p = 1; p <= Math.ceil(n / 50); p++) {
        if (p > 1) await nav(2)
        await check(all, p, 50)
      }
      for (const filter of ['submitted', 'graded', 'unsubmitted', 'all']) {
        await choose(0, labels[filter])
        const filtered = all.filter(([, s]) => filter === 'all' || s === filter || (filter === 'submitted' && s === 'returned'))
        await check(filtered, 1, 50)
        if (filtered.length > 50) await nav(3)
        await check(filtered, Math.ceil(filtered.length / 50), 50)
      }
      const search = root.getByPlaceholder('搜索学生姓名')
      await search.fill('  ' + all.at(-1)[0].toUpperCase() + ' ')
      await check(all.slice(-1), 1, 50)
      await search.fill('missing name')
      await check([], 1, 50)
      await search.fill('')
      await check(all, 1, 50)
      four(1)
      console.log('PASS', n, 'read phase', calls.join(','), 'release', order.join(','), 'local page/filter/search reads 0')
    }

    const old = ['stats', 'roster', 'grades']
    hold(old)
    await open(10, ['submissions'])
    const retry = root.getByRole('button', { name: '重试' })
    await retry.waitFor()
    await until(() => old.every(key => gates.get(key).request))
    data = fixture(20)
    fail = []
    await retry.click()
    await check(data.expected)
    four(5)
    for (const key of old) await release(key)
    await check(data.expected)
    await summary(data.stats)
    four(5)
    console.log('PASS retry retains new 20-row batch after earlier auxiliary responses')

    await nav(2)
    await check(data.expected, 2)
    data = fixture(10)
    data.roster.items[0].name = data.expected[0][0] = 'Updated learner'
    data.grades.items.find(g => g.studentId === 1003).status = 'returned'
    data.expected[2][1] = 'returned'
    hold(['grades'])
    await reminder.click()
    await until(() => gates.get('grades').request)
    assert.ok(await reminder.isDisabled())
    assert.equal(await rows.count(), 0)
    await release('grades')
    await check(data.expected)
    await summary(data.stats)
    assert.equal(calls[9], 'reminder')
    four(10)
    console.log('PASS mock reminder reload replaces roster and grade, clamps page 2 to 1')

    const expected = data.expected
    const stats = data.stats
    data = fixture(20)
    data.submissions.items = fixture(10).submissions.items
    data.submissions.items.push({ id: 2002, studentId: 1002, status: 'submitted', submittedAt: '2026-11-04T10:00:00' })
    expected[1][1] = 'submitted'
    fail = old
    await reminder.click()
    await until(() => calls.length >= 19 && reminder.isEnabled())
    await check(expected)
    await summary(stats)
    assert.equal(calls[14], 'reminder')
    four(15)
    console.log('PASS failed auxiliaries retain previous snapshots while new submission appears')

    fail = ['reminder']
    await reminder.click()
    await until(() => calls.length >= 20 && reminder.isEnabled())
    await check(expected)
    assert.deepEqual(calls.slice(19), ['reminder'])
    await open(10, [], true)
    await check(data.expected)
    assert.ok(await reminder.isDisabled())
    four(1)
    console.log('PASS mock reminder failure no refresh, past due disabled, no page errors')
  } catch (err) {
    console.error({ calls, errors, view: (await root.innerText().catch(() => '')).slice(0, 650) })
    throw err
  } finally {
    for (const gate of gates.values()) gate.release()
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
