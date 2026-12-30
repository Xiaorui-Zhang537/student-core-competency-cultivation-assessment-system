// Usage: timeout -k 5s 180s node student-detail-course-reads.cjs DIST before|after [teacher|admin|preReady|fallback|admin-smoke|mount-default|mount-empty|mount-error|mount-deep|mount-route|mount-leave|mount-picker|mount-watch ...]
// Normal synthetic detail-page reads only; all requests intercepted, no app backend or model.
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]),
  mode = process.argv[3],
  after = mode === 'after',
  origin = 'http://127.0.0.1:39764'
assert.ok(['before', 'after'].includes(mode))
const core = fs.readdirSync(path.join(dist, 'assets')).find((s) => /^echartsCore-.*\.js$/.test(s))
assert.ok(core)
const cases = ['admin', 'admin-default', 'admin-empty', 'admin-error', 'admin-invalid', 'admin-nocourses', 'teacher']
const gate = () => {
  let open
  const wait = new Promise((r) => (open = r))
  return { wait, open }
}
async function run(browser, name) {
  const smoke = name === 'admin-smoke'
  const mount = ['mount-default', 'mount-empty', 'mount-error', 'mount-deep', 'mount-route', 'mount-leave', 'mount-picker', 'mount-watch'].includes(name)
  const heldFallback = name === 'mount-picker' || name === 'mount-watch'
  assert.ok(mount || smoke || cases.includes(name))
  const admin = name.startsWith('admin') || smoke,
    pre = name === 'preReady',
    role = admin ? 'ADMIN' : 'TEACHER',
    base = admin ? '/admin/students/42' : '/teacher/students/42'
  const ctx = await browser.newContext({
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
    viewport: { width: 1440, height: 1000 },
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(18000)
  let action = 'initial',
    fail = false
  const pending = gate(),
    firstGrade = gate(),
    heldRadar = gate(),
    rows = [],
    other = [],
    errors = [],
    writes = []
  const courses = (name === 'admin-nocourses' ? [] : [70, 71]).map((id) => ({ id: String(id), title: 'Fixture course ' + id, progress: id }))
  let detailReads = 0
  const profile = { id: 42, nickname: 'Fixture learner', mbti: 'INTJ' }
  const waitPaint = () =>
    p.evaluate(
      () =>
        new Promise((r) => {
          const t = setTimeout(r, 500)
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              clearTimeout(t)
              r()
            }),
          )
        }),
    )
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
        key = u.pathname,
        params = Object.fromEntries(u.searchParams)
      if (req.method() !== 'GET') {
        writes.push([req.method(), key])
        return rt.abort()
      }
      if (u.origin !== origin) return rt.abort()
      if (!key.startsWith('/api/')) {
        const f = path.resolve(dist, path.extname(key) ? '.' + key : 'index.html')
        return f.startsWith(dist + path.sep) ? rt.fulfill({ path: f }) : rt.abort()
      }
      const ok = (data) => rt.fulfill({ json: { code: 200, data } })
      const e = [{ eventType: 'lesson', title: 'Fixture event old ' + action, occurredAt: '2026-02-01T08:00:00' }, { eventType: 'lesson', title: 'Fixture event ' + action, occurredAt: '2026-02-01T09:00:00' }]
      const scope = params.courseId || ''
      if (key === (admin ? '/api/admin/ability/radar' : '/api/teachers/ability/radar')) {
        rows.push([action, 'radar', scope])
        if (heldFallback && scope === '70') await heldRadar.wait
        assert.deepEqual(params, { studentId: '42', courseId: scope })
        return fail
          ? rt.fulfill({ status: 503, json: { message: 'fixture offline' } })
          : ok({
              dimensions: ['A', 'B', 'C'],
              studentScores: [Number(scope), 2, 3],
              classAvgScores: [40, 40, 40],
            })
      }
      if (key === (admin ? '/api/admin/people/students/42' : '/api/teachers/students/42/activity')) {
        rows.push([action, 'activity', scope])
        assert.deepEqual(
          params,
          admin ? { ...(scope ? { courseId: scope } : {}), eventLimit: '8' } : { days: '7', limit: '8' },
        )
        if (admin && action === 'initial' && ++detailReads === 1) {
          if (name === 'admin-error') return rt.fulfill({status:503,json:{message:'fixture initial failure'}})
          if (name === 'admin-empty') return ok({student:profile,courses,recentEvents:[]})
          if (name === 'admin-invalid') return ok({student:profile,courses,recentEvents:[{title:'Invalid event'}]})
        }
        return fail
          ? rt.fulfill({ status: 503, json: { message: 'fixture offline' } })
          : ok(admin ? { student: profile, courses, recentEvents: e } : { recentEvents: e })
      }
      if (key === '/api/grades/student/42/page') {
        const thisAction = action
        rows.push([thisAction, 'grades', scope])
        assert.deepEqual(params, { page: '1', size: '10', ...(scope ? { courseId: scope } : {}) })
        if (pre && thisAction === 'initial') {
          firstGrade.open()
          await pending.wait
        }
        return ok({
          items: [
            { id: 1, assignmentTitle: 'Fixture grade ' + thisAction, courseId: Number(scope || 70), score: 80 },
          ],
          total: 1,
          page: 1,
          size: 10,
          totalPages: 1,
        })
      }
      other.push([action, key + u.search])
      if (key === '/api/users/profile') return ok({ id: 9, username: 'Fixture', role })
      if (key === '/api/teachers/students/42') return ok(profile)
      if (key === '/api/teachers/students/42/courses') {
        if (mount) {
          await pending.wait
          if (name === 'mount-error') return rt.fulfill({ status: 503, json: { message: 'fixture offline' } })
          if (name === 'mount-empty') return ok([])
        }
        return ok(courses)
      }
      return ok(/unread.*count/i.test(key) ? 0 : key.endsWith('/history') ? { items: [], total: 0 } : {})
    })
    const doPick = async (from, to) => {
      await p.getByRole('main').getByRole('button', { name: from, exact: true }).first().click()
      await p.locator('.ui-popover-menu').getByRole('button', { name: to, exact: true }).click()
    }
    const pick = (a, b) =>
      doPick(a === '' ? 'All courses' : 'Fixture course ' + a, b === '' ? 'All courses' : 'Fixture course ' + b)
    const shown = (s) => p.getByText(s, { exact: true }).first().waitFor()
    const chart = async (scope) => {
      await p.waitForFunction(
        async ({ url, scope }) => {
          const mod = await import(url),
            api = Object.values(mod).find((x) => x && typeof x.getInstanceByDom === 'function')
          const el = document.querySelector('.radar-chart')
          if (!api || !el) return false
          return api.getInstanceByDom(el)?.getOption()?.series?.[0]?.data?.[0]?.value?.[0] === scope
        },
        { url: origin + '/assets/' + core, scope: Number(scope) },
      )
    }
    const expected = (label, r, a, g, s) => {
      const rr = rows.filter((x) => x[0] === label),
        histogram = (type) =>
          rr
            .filter((x) => x[1] === type)
            .map((x) => x[2])
            .sort()
      assert.deepEqual(histogram('radar'), Array(r).fill(s), label + ' radar')
      assert.deepEqual(histogram('activity'), Array(a).fill(admin ? s : ''), label + ' activity')
      assert.deepEqual(histogram('grades'), Array(g).fill(s), label + ' grades')
      console.log(JSON.stringify({ mode, name, action: label, radar: r, activity: a, grades: g, course: s }))
    }
    const ready = async (label, s, readGrade = true) => {
      await shown('Fixture event ' + label)
      if (readGrade) await shown('Fixture grade ' + label)
      await chart(s)
      await waitPaint()
    }
    if (mount) {
      const deep = name === 'mount-deep',
        roster = '/api/teachers/students/42/courses',
        radar = '/api/teachers/ability/radar',
        scopes = () => rows.filter(([, kind]) => kind === 'radar').map(([, , scope]) => scope)
      const rosterRequest = p.waitForRequest((r) => new URL(r.url()).pathname === roster)
      await p.goto(origin + base + (deep ? '?courseId=70' : ''), { waitUntil: 'domcontentloaded' })
      await rosterRequest
      // These panels must finish while the course list is still held.
      await shown('Fixture grade initial')
      await shown('Fixture event initial')
      if (deep) await chart(70)
      assert.deepEqual(scopes(), deep ? ['70'] : [])
      if (name === 'mount-route' || name === 'mount-leave') {
        const target = name === 'mount-leave' ? '/teacher/courses' : { query: { courseId: '71' } }
        await p.evaluate((to) => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(to), target)
        if (name === 'mount-leave') await p.waitForURL('**/teacher/courses')
      }
      const rosterDone = p.waitForResponse((r) => new URL(r.url()).pathname === roster)
      const delayedRadar = heldFallback && after
        ? p.waitForRequest((r) => new URL(r.url()).pathname === radar && new URL(r.url()).searchParams.get('courseId') === '70')
        : null
      pending.open()
      await (await rosterDone).finished()
      if (heldFallback) {
        if (delayedRadar) await delayedRadar
        await waitPaint()
        action = 'pick71'
        if (name === 'mount-picker') await pick('', '71')
        else await p.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({ query: { courseId: '71' } }))
        await chart(71)
        const stale = after ? p.waitForResponse((r) => new URL(r.url()).pathname === radar && new URL(r.url()).searchParams.get('courseId') === '70') : null
        heldRadar.open()
        if (stale) await (await stale).finished()
      }
      await p.waitForLoadState('networkidle')
      const expectedScopes = heldFallback ? (after ? ['70', '71'] : ['71']) :
        deep || (after && name === 'mount-default') ? ['70'] : after && name === 'mount-route' ? ['71'] : []
      assert.deepEqual(scopes(), expectedScopes)
      if (expectedScopes.length) await chart(Number(expectedScopes.at(-1)))
      else assert.equal(await p.locator('.radar-chart').count(), 0)
      assert.equal(other.filter(([, endpoint]) => endpoint === roster).length, 1)
      assert.deepEqual(rows.filter(([, kind]) => kind === 'activity').map(([, , scope]) => scope),
        heldFallback ? ['', ''] : [''])
      assert.deepEqual(rows.filter(([, kind]) => kind === 'grades').map(([, , scope]) => scope),
        name === 'mount-picker' ? ['', '71'] : [deep ? '70' : ''])
      assert.deepEqual(writes, [])
      assert.deepEqual(errors, [])
      console.log(JSON.stringify({ mode, name, scopes: scopes(), rosterReads: 1, rows, writes, errors }))
      return
    }
    const noQuery = ['admin-default','admin-nocourses'].includes(name)
    await p.goto(origin + base + (noQuery ? '' : '?courseId=70'), { waitUntil: 'domcontentloaded' })
    if (name.startsWith('admin-') && !smoke) {
      await shown('Fixture event initial')
      await shown('Fixture grade initial')
      if (name !== 'admin-nocourses') await chart('70')
      await p.waitForLoadState('networkidle')
      const scopes = rows.filter(([,kind]) => kind === 'activity').map(([, , scope]) => scope)
      const expectedScopes = name === 'admin-default' ? ['', '70'] :
        name === 'admin-nocourses' ? (after ? [''] : ['', '']) : ['70','70']
      assert.deepEqual(scopes, expectedScopes, name)
      const titles=await p.getByText(/^Fixture event (old )?initial$/).allTextContents()
      assert.deepEqual(titles.slice(0,2),['Fixture event initial','Fixture event old initial'])
      assert.deepEqual(writes,[]); assert.deepEqual(errors,[])
      console.log(JSON.stringify({mode,name,scopes,rows,titles,writes,errors}));return
    }
    if (pre) {
      await firstGrade.wait
      await chart('70')
      await shown('Fixture event initial')
    } else await ready('initial', '70')
    expected('initial', 1, admin && !after ? 2 : 1, 1, '70')
    const different = 1
    if (name === 'fallback') {
      // A selection that does not actually change the effective URL-backed course still refreshes.
      action = 'equalScope'
      await pick('', '70')
      await ready(action, '70')
      expected(action, 1, 1, 1, '70')
      action = 'clearSameScope'
      await pick('70', '')
      await ready(action, '70')
      expected(action, 1, 1, 1, '70')
      // Exercise the public router's query-only navigation: no picker event is emitted.
      action = 'routeOnly'
      await p.evaluate(async () => {
        const router = document.querySelector('#app').__vue_app__.config.globalProperties.$router
        await router.push({ query: { courseId: '71' } })
      })
      await ready(action, '71', false)
      expected(action, 1, 1, 0, '71')
    } else {
      action = 'change'
      await pick(admin ? '70' : '', '71')
      await ready(action, '71')
      expected(action, pre ? 1 : different, pre ? 1 : different, 1, '71')
      if (pre) {
        // Wait for the mount read to finish without asserting that its late grades should replace newer ones.
        const finished = p.waitForResponse((r) => {
          const u = new URL(r.url())
          return u.pathname === '/api/grades/student/42/page' && u.searchParams.get('courseId') === '70'
        })
        pending.open()
        await (await finished).finished()
        await p.waitForLoadState('networkidle')
      }
      action = 'reselect'
      await pick('71', '71')
      await ready(action, '71')
      expected(action, 1, 1, 1, '71')
      if (pre) {
        action = 'readyChange'
        await pick('71', '70')
        await ready(action, '70')
        expected(action, different, different, 1, '70')
      }
      if (!pre && !smoke) {
        action = 'range'
        await doPick('Last 7 days', 'Last 30 days')
        await shown('Fixture event range')
        await waitPaint()
        expected(action, 0, 1, 0, '71')
        action = 'failedChange'
        fail = true
        await pick('71', '70')
        await shown('Fixture grade failedChange')
        await p.waitForLoadState('networkidle')
        await chart('71')
        // Without synthetic gradedAt rows the admin fallback is empty; the teacher view keeps the last events.
        assert.equal(await p.getByText('Fixture event range', { exact: true }).count(), admin ? 0 : 1)
        expected(action, different, different, 1, '70')
        action = 'recover'
        fail = false
        await pick('70', '70')
        await ready(action, '70')
        expected(action, 1, 1, 1, '70')
        action = 'back'
        await pick('70', '71')
        await ready(action, '71')
        expected(action, different, different, 1, '71')
      }
    }
    assert.deepEqual(writes, [])
    assert.deepEqual(errors, [])
    console.log(
      JSON.stringify({
        mode,
        name,
        other: other.sort(),
        writes,
        errors,
      }),
    )
  } catch (err) {
    console.error('Case:', name, 'stage:', action, 'reads:', rows)
    throw err
  } finally {
    pending.open()
    heldRadar.open()
    await ctx.close()
  }
}
;(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true })
  try {
    for (const c of process.argv.slice(4).length ? process.argv.slice(4) : cases) await run(b, c)
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
