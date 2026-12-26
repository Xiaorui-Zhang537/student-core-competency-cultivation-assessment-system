// node teacher-assignment-list.cjs frontend/dist before|after
// Fully intercepted production Vue app: synthetic data, no remote host or accounts.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2])
assert.ok(['before', 'after'].includes(process.argv[3]))
const before = process.argv[3] === 'before'
const singleStart = process.argv.includes('--single-start')
assert(!singleStart || !before)
const mountSmoke = process.argv.includes('--mount-smoke')
assert(!mountSmoke || singleStart)
const origin = 'http://127.0.0.1:31000'
const courses = [{ id: '51', teacherId: '12', title: 'Course A' }, { id: '52', teacherId: '12', title: 'Course B' }]
const rows = courses.flatMap(course => Array.from({length: 60}, (_, i) => ({
  id: course.id + String(i).padStart(2, '0'), title: course.title + ' work ' + (i + 1), courseId: course.id,
  status: i % 2 ? 'published' : 'draft', dueDate: '2099-05-22 14:30:00'
})))
function list(q) {
  const data = rows.filter(row => (!q.courseId || q.courseId === row.courseId) && (!q.status || q.status === row.status))
  const { page, size } = q
  return {
    items: data.slice((page - 1) * size, page * size), total: data.length,
    page: Number(page), size: Number(size), totalPages: Math.ceil(data.length / size)
  }
}
const q = (cid = '51', page = 1, status = '', size = 10) => ({
  page: String(page), size: String(size), ...(cid && {courseId:cid}), ...(status && {status})
})
async function main() {
  const exe = process.env.CHROMIUM_EXECUTABLE
  const bin = !exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch(exe ? {executablePath:exe, headless:true} : { executablePath: await bin.executablePath(), args: bin.args, headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const root = page.locator('main.flex-1')
  const titles = root.locator('h3.font-bold')
  const errors = [], holds = new Map()
  let calls, details, empty, unavailable, badDetail
  let count = 0
  const frames = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  function hold(key) {
    const gate = {}
    gate.promise = new Promise(resolve => { gate.open = resolve })
    holds.set(key, gate)
  }
  async function until(predicate) {
    for (let i = 0; i < 300; ++i) {
      if (await predicate()) return
      await page.waitForTimeout(30)
    }
    throw new Error('Condition not reached')
  }
  async function release(key) {
    const gate = holds.get(key)
    await until(() => gate.req)
    const response = page.waitForResponse(r => r.request() === gate.req)
    gate.open()
    const res = await response
    await res.finished()
    holds.delete(key)
    await frames()
  }
  async function open(url = '/teacher/assignments', options = {}) {
    assert.equal(holds.size, 0)
    calls = []
    details = []
    empty = !!options.empty
    unavailable = !!options.unavailable
    badDetail = !!options.badDetail
    for (const key of options.hold || []) hold(key)
    await page.goto(origin + url, { waitUntil: 'domcontentloaded' })
    await root.locator('.search-field').waitFor()
  }
  function group(label) {
    assert.deepEqual(errors, [])
    console.log('PASS', label, JSON.stringify(calls))
    count++
  }
  async function check(expectedCalls, dataQuery = expectedCalls.at(-1), displayedPage = dataQuery.page) {
    await until(() => calls.length >= expectedCalls.length)
    const expected = list(dataQuery)
    const values = expected.items.map(x => x.title)
    if (values.length) {
      await root.getByText(values[0], {exact:true}).waitFor()
      await root.getByText('共 ' + expected.total + ' 条', {exact:true}).waitFor()
    } else {
      await root.getByText('暂无作业', {exact:true}).waitFor()
    }
    await frames()
    assert.deepEqual(calls, expectedCalls)
    assert.deepEqual(await titles.allInnerTexts(), values)
    assert.equal(await root.locator('.pg-current').innerText(), String(displayedPage))
    assert.equal(await root.locator('.pg-current + span + span').innerText(), String(Math.max(1, expected.totalPages)))
    assert.deepEqual(errors, [])
  }
  async function choose(i, label) {
    await root.locator('button.ui-pill--select').nth(i).click()
    await page.locator('.ui-popover-menu').getByRole('button', {name:label, exact:true}).click()
  }
  const next = () => root.locator('button.pg-btn').nth(2).click()
  const change = (query, previousPage = 1) => before ? [{...query, page:String(previousPage)}, query] : [query]
  const start = (query = q()) => singleStart ? [query] : [query, query]
  page.on('pageerror', e => errors.push(e.message))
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
      const {origin: host, pathname: p, searchParams} = new URL(req.url())
      if (req.method() !== 'GET') { errors.push(req.method() + ' ' + p); return route.abort() }
      if (host !== origin) return route.abort()
      if (!p.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(p) ? '.' + p : 'index.html')
        return file.startsWith(dist + path.sep) ? route.fulfill({ path: file }).catch(() => route.abort()) : route.abort()
      }
      const ok = data => route.fulfill({json:{code:200, data, message:'Success'}})
      const fail = msg => route.fulfill({status:503, json:{message:msg}})
      if (p === '/api/users/profile') return ok({id:'12',username:'Fixture Teacher',role:'TEACHER'})
      if (p === '/api/courses') {
        if (searchParams.get('page') !== '1' || searchParams.get('size') !== '100') errors.push('Unexpected courses query')
        return ok({items:empty ? [] : courses, page:1,size:100,total:empty ? 0 : 2,totalPages:1})
      }
      const isDetail = /^\/api\/courses\/(51|52)$/.test(p)
      if (!isDetail && p !== '/api/assignments') {
        if (/^\/api\/(assignments|courses|grades|submissions)\//.test(p)) errors.push('Unexpected ' + p)
        return ok(/unread.*count/i.test(p) ? 0 : [])
      }
      const query = Object.fromEntries(searchParams)
      if (isDetail) details.push(p.split('/').at(-1))
      else calls.push(query)
      const gate = holds.get(isDetail ? 'detail' : calls.length)
      if (gate && !gate.req) {
        gate.req = req
        await gate.promise
      }
      if (isDetail) return badDetail ? fail('Fixture course unavailable') : ok(courses.find(c => p.endsWith('/' + c.id)))
      return unavailable ? fail('Fixture list unavailable') : ok(list(query))
    })
    await open()
    await check(start())
    assert.deepEqual(details, ['51'])
    group('default')

    await open('/teacher/assignments?courseId=52&openCreate=1')
    await check(start(q('52')))
    assert.deepEqual(details, ['52'])
    assert.equal(await page.locator('#assignmentForm button.ui-pill--select').first().innerText(), 'Course B')
    group('deep link, create modal with selected course')

    await open('/teacher/courses/52/assignments')
    await check([q('')])
    assert.deepEqual(details, ['52'])
    group('course path: existing query unchanged')

    if (mountSmoke) {
      await checkLateReads()
      console.log('PASS',count,'mount smoke groups')
      return
    }
    await open(undefined, {empty:true})
    await root.getByText('暂无作业', {exact:true}).waitFor()
    await frames()
    assert.deepEqual(calls, [])
    assert.deepEqual(details, [])
    assert.equal(await root.getByRole('button', {name:'创建作业'}).isDisabled(), true)
    group('no courses')

    for (const [i, label, cid, status] of [[0,'Course B','52',''], [1,'草稿','51','draft']]) {
      await open()
      await check(start())
      calls = []
      await next()
      await check([q('51',2)])
      calls = []
      const final = q(cid,1,status)
      const outdated = q(cid,2,status)
      if (before) hold(1)
      await choose(i, label)
      const expected = change(final, 2)
      await check(expected, final)
      if (before) {
        await release(1)
        await check(expected, outdated, 1)
      }
      group('page 2 → ' + label + ', displayed page 1; first row ' + await titles.first().innerText())
      calls = []
      await choose(i, label)
      await check([final])
      calls = []
      await next()
      await check([outdated])
      calls = []
      await choose(i, label)
      await check([outdated])
      group('same-value refresh on pages 1 and 2 for ' + label)
    }

    await open(undefined, {hold:['detail']})
    await check([q()])
    await choose(0, 'Course B')
    const changed = [q(), ...change(q('52'))]
    await check(changed)
    await choose(1, '草稿')
    changed.push(...change(q('52',1,'draft')))
    await check(changed)
    await release('detail')
    if (!singleStart) changed.push(q('52',1,'draft'))
    await check(changed)
    group('filters used while detail is pending')

    await open(undefined, {hold:singleStart ? ['detail',1] : ['detail',1,2]})
    await until(() => calls.length === 1)
    await release('detail')
    if (!singleStart) await until(() => calls.length === 2)
    await frames()
    assert.equal(await root.getByText('正在加载作业...', {exact:true}).isVisible(), true)
    assert.equal(await titles.count(), 0)
    if (!singleStart) await release(2)
    await release(1)
    await check(start())
    group('loading retained after detail when lists are pending')

    await open(undefined, {badDetail:true})
    await check(start())
    await page.getByText('Fixture course unavailable', {exact:true}).first().waitFor()
    group('course detail failure')

    await open()
    await check(start())
    unavailable = true
    calls = []
    await choose(0, 'Course B')
    await page.getByText('Fixture list unavailable', {exact:true}).first().waitFor()
    await check(change(q('52')), q())
    unavailable = false
    calls = []
    await choose(0, 'Course B')
    await check([q('52')])
    group('selector failure followed by explicit reselect')

    await open()
    await check(start())
    calls = []
    await choose(1, '已发布')
    await check(change(q('51',1,'published')))
    await choose(0, 'Course B')
    await check([...change(q('51',1,'published')), ...change(q('52',1,'published'))])
    group('page 1 status and course changes')
    calls = []
    await choose(2, '20')
    await check([q('52',1,'published',20)])
    await next()
    await check([q('52',1,'published',20), q('52',2,'published',20)])
    await choose(2, '50')
    await check([q('52',1,'published',20), q('52',2,'published',20), q('52',1,'published',50)])
    group('page sizes and navigation')
    calls = []
    await root.locator('input.search-field').fill('demo')
    await check([{...q('52',1,'published',50),search:'demo'}])
    await root.getByRole('button',{name:'清空',exact:true}).click()
    await check([{...q('52',1,'published',50),search:'demo'},q('52',1,'published',50)])
    group('debounce and clear retain query shape')
    await checkLateReads()
    console.log('PASS', count, 'groups;', errors.length, 'unexpected requests or page errors')

    async function checkLateReads() {
      await open(undefined, {hold:['detail',1]})
      await until(() => calls.length === 1)
      await choose(0,'Course B')
      const interleave = [q(), ...change(q('52'))]
      await check(interleave)
      await release(1)
      await check(interleave, singleStart ? q('52') : q())
      await release('detail')
      if (!singleStart) interleave.push(q('52'))
      await check(interleave)
      group('slow A response before detail completes on B; eventual first row ' + await titles.first().innerText())
      if (singleStart) {
        // Superseded A fails after B has rendered. Keep B rows, totals and silence.
        await open(undefined, {hold:['detail',1]})
        await until(() => calls.length === 1)
        await choose(0,'Course B')
        await check([q(),q('52')])
        unavailable = true
        await release(1)
        unavailable = false
        await release('detail')
        await check([q(),q('52')])
        assert.equal(await page.getByText('Fixture list unavailable',{exact:true}).count(),0)
        group('late list failure cannot invalidate B')
      }
    }
  } catch (e) {
    console.error({calls,details,errors,body:(await root.innerText({timeout:2000}).catch(() => '')).slice(0,650)})
    throw e
  } finally { await browser.close() }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
