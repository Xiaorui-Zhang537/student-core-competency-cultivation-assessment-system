// node teacher-course-identity.cjs FRONTEND_DIST before|after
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
  page.setDefaultTimeout(30000)
  const root = page.locator('main.flex-1')
  const errors = []
  let calls, opts, count = 0
  const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const until = async (fn, label) => {
    for (let i = 0; i < 320; ++i) {
      if (await fn()) return
      await page.waitForTimeout(35)
    }
    throw Error('Missing ' + label)
  }
  const visible = text => root.getByText(text, { exact: true }).filter({visible:true}).first().waitFor()
  const check = sequence => {
    assert.deepEqual(normalize(calls), normalize(sequence))
    assert.deepEqual(errors, [])
  }
  let pending = [], specs = {}, visits = {}
  function deferred() {
    let open
    const promise = new Promise(r => { open = r })
    return { promise, open }
  }
  function plan(id, nth, result = {}) { specs[id + ':' + nth] = result }
  async function finish(id, nth) {
    const g = pending.find(x => x.key === id + ':' + nth)
    assert.ok(g)
    const received = page.waitForResponse(r => r.request() === g.request)
    g.open()
    await (await received).finished()
    await frames()
    await page.waitForTimeout(100)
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
        return ok(data)
      }
      if (p === '/api/users/profile') return ok({ id: '12', username: 'Fixture Teacher', role: 'TEACHER' })
      if (p === '/api/courses') return ok({ items: courses, page: 1, size: 10, total: 2, totalPages: 1 })
      for (const course of courses) {
        const id = course.id
        const lessons = fixture(id, id === 51 ? opts.n : 2)
        if (p === '/api/courses/' + id) {
          calls.push('detail' + id)
          visits[id] = (visits[id] || 0) + 1
          const key = id + ':' + visits[id]
          const spec = specs[key] || {}
          if (spec.hold) {
            const g = deferred()
            pending.push({...g,key,request:req})
            await g.promise
          }
          if (spec.fail) return route.fulfill({status:503,json:{message:'Fixture unavailable: ' + key}})
          const data = spec.suffix ? {...course, title: course.title + spec.suffix, description: course.description + spec.suffix} : course
          return ok(spec.wrapped ? {data} : data)
        }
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
    // A briefly retained detail heading can have the same text after back; choose the catalog card.
    const card = id => root.locator('.cursor-pointer').getByRole('heading', {level:3, name:'Course ' + id, exact:true})
    const start = async (configure = () => {}) => {
      opts = { n: 3 }
      calls = []
      pending = []; specs = {}; visits = {}
      configure()
      await page.goto(origin + catalog, { waitUntil: 'domcontentloaded' })
      await card(51).waitFor()
    }
    const choose = async id => {
      const previous = visits[id] || 0
      await card(id).click()
      await page.waitForURL(origin + catalog + '/' + id)
      await until(() => visits[id] > previous, 'course detail request ' + id)
    }
    const ready = async (id, n, suffix = '') => {
      await until(() => calls.includes('chapters' + id), 'completed course stages ' + id)
      await visible('Intro ' + id + suffix)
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
        assert.deepEqual(await row.locator('.ui-chip').allInnerTexts(), [material(id).originalName])
      }
    }
    async function identity(id, suffix = '') {
      await visible('Intro ' + id + suffix)
      const title = 'Course ' + id + suffix
      assert.equal(await root.locator('nav span').last().innerText(), title)
      await root.getByRole('heading', {name:title,exact:true}).waitFor()
    }
    const back = async () => {
      await page.goBack()
      await page.waitForURL(origin + catalog)
      await card(51).waitFor()
    }
    const held = (id, nth) => until(() => pending.some(x => x.key === id + ':' + nth), 'held ' + id + ':' + nth)
    const toast = (key) => page.getByText('Fixture unavailable: ' + key,{exact:true})
    function passed(name, message) {
      assert.deepEqual(errors, [])
      console.log('PASS', name, message)
      count++
    }


    for (const wrapped of [false,true]) {
      await start(() => plan(51,1,{wrapped}))
      await choose(51); await ready(51,3); await identity(51)
      check(expected(51,3))
      passed('active read ' + (wrapped ? 'nested' : 'plain'), '9 GETs')
    }

    await start(() => plan(51,1,{fail:true}))
    await choose(51)
    await visible('未找到课程'); await toast('51:1').first().waitFor()
    await until(() => calls.includes('chapters51'),'cold 503 downstream')
    check(['detail51',...expected(51,3).slice(3)])
    passed('current 503, cold', 'notice + not found, existing lesson fallback')

    for (const fail of [false,true]) {
      await start(() => plan(51,1,{hold:true,fail}))
      await choose(51); await held(51,1); await back()
      await choose(52); await ready(52,2); await identity(52)
      const prefix=['detail51',...expected(52,2)]
      check(prefix)
      await finish(51,1)
      await identity(before && !fail ? 51 : 52)
      await visible('Lesson 5201'); await visible('Notes 52.pdf')
      if (fail && before) await toast('51:1').first().waitFor()
      else assert.equal(await toast('51:1').count(),0)
      check(prefix)
      if (!fail) {
        const target = before ? '51' : '52'
        await root.getByRole('button',{name:'学生管理',exact:true}).click()
        await page.waitForURL(origin + catalog + '/' + target + '/students')
        passed('late success after B loaded', 'B lessons; metadata and students link ' + target)
      } else passed('late 503 after B loaded', before ? 'stale toast' : 'no stale toast')
    }

    for (const fail of [false,true]) {
      await start(() => {plan(51,1,{hold:true,fail});plan(52,1,{hold:true})})
      await choose(51); await held(51,1); await back()
      await choose(52); await held(52,1); await visible('正在加载课程详情...')
      await finish(51,1)
      if(before && fail) {await visible('未找到课程');await toast('51:1').first().waitFor()}
      else if(before) await identity(51)
      else {await visible('正在加载课程详情...');assert.equal(await root.getByText('Intro 51',{exact:true}).count(),0)}
      if (!before) assert.equal(await toast('51:1').count(),0)
      await finish(52,1); await ready(52,2); await identity(52)
      check(['detail51',...expected(52,2)])
      passed('late A '+(fail ? '503':'200')+' while B still loading',before ? 'spinner lost until B completed' : 'B spinner retained')
    }

    await start(() => {plan(51,1,{hold:true,suffix:' first'});plan(51,2,{suffix:' second'})})
    await choose(51); await held(51,1); await back()
    await choose(52); await ready(52,2); await back()
    await choose(51); await ready(51,3,' second'); await identity(51,' second')
    await finish(51,1); await identity(51,before ? ' first' : ' second')
    check(['detail51',...expected(52,2),...expected(51,3)])
    passed('A → B → new A, old A returns last', before ? 'first response replaced new title' : 'second mount retained')

    await start(() => plan(52,1,{fail:true}))
    await choose(51); await ready(51,3); await back(); calls=[]
    await choose(52); await toast('52:1').first().waitFor()
    await until(() => calls.includes('chapters52'),'warm failure downstream')
    if (before) {await identity(51); check(['detail52','material51','video51',...expected(52,2).slice(3)])}
    else {
      await visible('未找到课程')
      assert.equal(await root.getByRole('button',{name:'学生管理',exact:true}).count(),0)
      assert.equal(await root.locator('input[type=file]').count(),0)
      check(['detail52',...expected(52,2).slice(3)])
    }
    passed('active B 503 after cached A',before ? 'A metadata and A file lists' : 'not found, no A file lists')

    await start(() => {plan(51,2,{fail:true});plan(51,3,{suffix:' refreshed'})})
    await choose(51); await ready(51,3); await back()
    await choose(51); await toast('51:2').first().waitFor(); await ready(51,3); await identity(51); await back()
    await choose(51); await ready(51,3,' refreshed'); await identity(51,' refreshed')
    check([...expected(51,3),...expected(51,3),...expected(51,3)])
    passed('same-course 503 cache and subsequent success', 'same-id fallback then updated metadata')
    calls=[]
    await root.getByRole('button',{name:'刷新',exact:true}).first().click()
    await until(() => calls.length === 4,'lesson refresh')
    await until(async () => await root.locator('.ui-chip').count() === 3,'refreshed lesson materials')
    check(['lessons51','files5101','files5102','files5103'])
    passed('manual lesson refresh','4 unchanged GETs')

    console.log('PASS',count,'groups;', errors.length,'unexpected requests or page errors')
  } catch(e) {
    console.error({calls,errors,url:page.url(),body:(await root.innerText({timeout:2000}).catch(() => '')).slice(0,1150)})
    throw e
  } finally {
    for(const g of pending) g.open()
    await browser.close()
  }
}
main().catch(e => {console.error(e);process.exitCode=1})
