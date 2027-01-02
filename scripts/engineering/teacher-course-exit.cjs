// node teacher-course-exit.cjs FRONTEND_DIST before|after
// Playwright 1.65.2 and @sparticuz/chromium 158.0.1; all app API routes intercepted.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const dist = path.resolve(process.argv[2])
assert.ok(['before', 'after'].includes(process.argv[3]))
const before = process.argv[3] === 'before'
const origin = 'http://127.0.0.1:39883'
const catalog = '/teacher/courses'
const courses = [51, 52].map(id => ({
  id, title: 'Course ' + id, description: 'Intro ' + id, teacherId: 12, status: 'PUBLISHED', category: 'art'
}))
const material = id => ({ id: id * 100, originalName: 'Notes ' + id + '.pdf', fileSize: 1024 })
const video = id => ({ id: id * 100 + 1, originalName: 'Demo ' + id + '.mp4', fileSize: 1024 })
const lessonId = (id, i) => id * 100 + i + 1
function fixture(id, n) {
  return Array.from({ length: n }, (_, i) => ({
    id: lessonId(id, i), title: 'Lesson ' + lessonId(id, i), chapterId: id + 500, weight: 1, courseId: id
  }))
}
function expected(id, n) {
  return ['detail' + id, 'material' + id, 'video' + id, 'lessons' + id,
    ...fixture(id, n).map(l => 'files' + l.id), 'assignments' + id, 'chapters' + id]
}
// Only the order within a simultaneous group of lesson-file reads is immaterial.
function normalize(keys) {
  const out = [], files = []
  const flush = () => out.push(...files.splice(0).sort())
  for (const key of keys) {
    if (key.startsWith('files')) files.push(key)
    else { flush(); out.push(key) }
  }
  flush()
  return out
}
async function main() {
  const bin = (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch({ executablePath: await bin.executablePath(), args: bin.args, headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const root = page.locator('main.flex-1')
  const errors = []
  let calls, gate, opts, count = 0
  const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const until = async (fn, label) => {
    for (let i = 0; i < 320; ++i) {
      if (await fn()) return
      await page.waitForTimeout(35)
    }
    throw Error('Missing ' + label)
  }
  const visible = text => root.getByText(text, { exact: true }).first().waitFor()
  const check = sequence => {
    assert.deepEqual(normalize(calls), normalize(sequence))
    assert.deepEqual(errors, [])
  }
  function hold(key) {
    gate = { key }
    gate.promise = new Promise(resolve => { gate.open = resolve })
  }
  const release = async () => {
    const response = page.waitForResponse(r => r.request() === gate.request)
    gate.open()
    const res = await response
    await res.finished()
    assert.equal(res.status(), opts.fail === gate.key ? 503 : 200)
    await frames()
  }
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
      const { origin: host, pathname: p, searchParams: query } = new URL(req.url())
      if (host !== origin) return route.abort()
      if (req.method() !== 'GET') { errors.push(req.method() + ' ' + p); return route.abort() }
      if (!p.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(p) ? '.' + p : 'index.html')
        return file.startsWith(dist + path.sep) ? route.fulfill({ path: file }).catch(() => route.abort()) : route.abort()
      }
      const ok = data => route.fulfill({ json: { code: 200, message: 'Success', data } })
      const read = async (key, data) => {
        calls.push(key)
        if (gate && gate.key === key && !gate.request) {
          gate.request = req
          await gate.promise
        }
        return opts.fail === key ? route.fulfill({ status: 503, json: { message: 'Fixture unavailable: ' + key } }) : ok(data)
      }
      if (p === '/api/users/profile') return ok({ id: '12', username: 'Fixture Teacher', role: 'TEACHER' })
      if (p === '/api/courses') return ok({ items: courses, page: 1, size: 10, total: 2, totalPages: 1 })
      for (const course of courses) {
        const id = course.id
        const lessons = fixture(id, id === 51 ? opts.n : 2)
        if (p === '/api/courses/' + id) return read('detail' + id, course)
        if (p === '/api/files/related' && query.get('relatedId') === String(id)) {
          if (query.get('purpose') === 'course_material') return read('material' + id, [material(id)])
          if (query.get('purpose') === 'course_video') return read('video' + id, [video(id)])
        }
        if (p === '/api/lessons/course/' + id) return read('lessons' + id, lessons)
        for (const l of lessons) {
          if (p === '/api/lessons/' + l.id + '/materials') return read('files' + l.id, [material(id)])
        }
        if (p === '/api/assignments' && query.get('courseId') === String(id)) {
          if (query.get('page') !== '1' || query.get('size') !== '100') errors.push('Wrong assignment query')
          const items = lessons.map(l => ({
            id: l.id + 1000, title: 'Task ' + l.id, assignmentType: 'course_bound', lessonId: l.id, courseId: id
          }))
          return read('assignments' + id, { items, page: 1, size: 100, total: items.length, totalPages: 1 })
        }
        if (p === '/api/chapters/course/' + id) return read('chapters' + id, [
          { id: id + 500, title: 'Chapter ' + id, courseId: id, orderIndex: 1 }
        ])
      }
      if (/^\/api\/(assignments|courses|files|chapters|lessons|grades|submissions)(\/|$)/.test(p)) errors.push('Unexpected ' + p)
      return ok(/unread.*count/i.test(p) ? 0 : [])
    })
    const start = async (options = {}) => {
      opts = { n: 3, ...options }
      calls = []
      gate = null
      if (opts.hold) hold(opts.hold)
      await page.goto(origin + catalog + (opts.fromList ? '' : '/51'), { waitUntil: 'domcontentloaded' })
      if (opts.fromList) await choose(51)
    }
    const choose = async id => {
      await root.getByRole('heading', { name: 'Course ' + id, exact: true }).click()
      await page.waitForURL(origin + catalog + '/' + id)
    }
    const ready = async (id, n, missing = 0) => {
      await visible('Intro ' + id)
      await visible(material(id).originalName)
      await visible(video(id).originalName)
      await visible('Chapter ' + id)
      const rows = root.locator('div[draggable=true]').filter({ hasText: 'Lesson ' })
      await until(async () => (await rows.count()) === n, 'lesson rows')
      await frames()
      for (let i = 0; i < n; i++) {
        const row = rows.nth(i)
        const number = lessonId(id, i)
        await row.getByText('Lesson ' + number, { exact: true }).waitFor()
        await row.getByText('Chapter ' + id, { exact: true }).waitFor()
        await row.getByText('Task ' + number, { exact: true }).waitFor()
        assert.deepEqual(await row.locator('.ui-chip').allInnerTexts(), missing === number ? [] : [material(id).originalName])
      }
    }
    function passed(name, message) {
      assert.deepEqual(errors, [])
      console.log('PASS', name, message)
      count++
    }

    const active = async (label, options = {}) => {
      await start(options)
      const sequence = expected(51, opts.n)
      if (options.hold) {
        await until(() => gate.request, options.hold)
        const cut = gate.key.startsWith('files') ? sequence.length - 2 : sequence.indexOf(gate.key) + 1
        await until(() => calls.length >= cut, 'all concurrent bindings')
        await frames()
        check(sequence.slice(0, cut))
        await release()
      }
      await ready(51, opts.n, opts.fail === 'files5101' ? 5101 : 0)
      check(sequence)
      passed(label, calls.join(' '))
    }
    const reload = async () => {
      await root.getByRole('button', {name:'刷新', exact:true}).first().click()
      await until(() => calls.length === 4, 'manual refresh + lesson materials')
      await until(async () => await root.locator('.ui-chip').count() === 3, 'fresh materials')
      await frames()
      check(['lessons51', 'files5101', 'files5102', 'files5103'])
    }
    const failure = async key => {
      const sequence = expected(51, 3)
      const cut = sequence.indexOf(key) + 1
      await start({ fail: key })
      if (key === 'detail51') {
        await visible('未找到课程')
        await until(() => calls.includes('chapters51'), 'existing fallback after detail failure')
        await frames()
        check(['detail51', ...sequence.slice(3)])
      } else {
        await until(() => calls.includes(key), key)
        await frames()
        await visible('Intro 51')
        if (cut > 2) await visible(material(51).originalName)
        if (cut > 3) await visible(video(51).originalName)
        if (cut > 4) await visible('Lesson 5101')
        if (cut > 8) await visible('Task 5101')
        await frames()
        assert.equal(await root.getByText('Chapter 51', {exact:true}).count(), 0)
        check(sequence.slice(0, cut))
      }
      passed('active 503 ' + key, calls.join(' '))
    }
    const leave = async (key, config = {}) => {
      const back = key === 'detail51'
      const switchCourse = !back && !config.catalogOnly
      await start({ hold: key, fromList: back, ...config })
      await until(() => gate.request, key)
      const seq = expected(51, opts.n)
      const cut = key.startsWith('files') ? seq.length - 2 : seq.indexOf(key) + 1
      const prefix = seq.slice(0, cut)
      await until(() => calls.length >= cut, 'initial reads')
      await frames()
      check(prefix)
      if (back) await page.goBack()
      else await root.locator('nav span.cursor-pointer').first().click()
      await page.waitForURL(origin + catalog)
      await root.getByRole('heading', { name:'Course 52', exact:true }).waitFor()
      if (switchCourse) {
        await choose(52)
        await ready(52,2)
        check([...prefix, ...expected(52,2)])
      } else check(prefix)
      const text = await root.innerText()
      const offset = calls.length
      await release()
      let tail = []
      if (before) {
        if (!switchCourse) tail = seq.slice(cut)
        else if (key === 'material51') tail = expected(52,2).slice(2)
        else if (key === 'video51') tail = expected(52,2).slice(3)
        else if (key === 'lessons51') tail = [...seq.slice(4, -2), ...expected(52,2).slice(-2)]
        else if (key.startsWith('files')) tail = expected(52,2).slice(-2)
        else if (key === 'assignments51') tail = expected(52,2).slice(-1)
      }
      if (tail.length) await until(() => calls.length >= offset + tail.length, 'old mount follow-ups')
      // The released response is finished. Give normal XHR continuations and rendering a turn as well.
      await frames()
      await page.waitForTimeout(120)
      assert.deepEqual(normalize(calls.slice(offset)), normalize(tail))
      assert.equal(await root.innerText(), text)
      assert.equal(page.url(), origin + catalog + (switchCourse ? '/52' : ''))
      passed('exit ' + key + (switchCourse ? ' → B' : ' → list') + (opts.fail ? ' 503' : ''), 'new GETs=' + tail.length + ' ' + tail.join(' '))
    }

    await active('active')
    calls = []
    await reload()
    passed('manual lesson refresh', calls.join(' '))
    await active('active, no lessons', { n:0 })
    await active('active, wait for materials', { hold:'material51' })
    await active('active, one failed binding', { hold:'files5101', fail:'files5101' })
    for (const key of ['detail51','material51','video51','lessons51','assignments51','chapters51']) await failure(key)
    await leave('detail51')
    await leave('lessons51', { catalogOnly:true, n:12 })
    for (const key of ['material51','video51','lessons51','files5101','assignments51','chapters51']) await leave(key)
    await leave('files5101', { fail:'files5101' })
    console.log('PASS', count, 'groups;', errors.length, 'unexpected requests or page errors')
  } catch (e) {
    console.error({ calls, errors, url:page.url(), body: (await root.innerText({ timeout: 2000 }).catch(() => '')).slice(0, 1150) })
    throw e
  } finally {
    if (gate) gate.open()
    await browser.close()
  }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
