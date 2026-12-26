// node teacher-badge-reads.cjs <path-to-dist> before|after [--latest]
// Real local Vue bundle and controls. Synthetic, intercepted GETs only.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2])
assert.ok(['before', 'after'].includes(process.argv[3]))
const before = process.argv[3] === 'before'
const latest = process.argv.includes('--latest')
assert.ok(!latest || !before)
const reads = before ? 2 : 1
const origin = 'http://127.0.0.1:31000'
const courses = [{ id: '51', teacherId: '12', title: 'Course A' }, { id: '52', teacherId: '12', title: 'Course B' }]
const past = '2000-01-01 00:00:00'
const future = '2099-12-31 23:59:59'
function row(i, fields = {}) {
  return { id:String(5100+i), courseId:'51', title:'Exercise '+i, status:'published', dueDate:past, ...fields }
}
const allPast = Array.from({length: 60}, (_,i) => row(i))
const mixed = [
  row(0), row(1), row(2), row(3, {dueDate:undefined, dueAt:past}), row(4, {status:'draft'}),
  row(5, {status:'scheduled'}), row(6, {status:'closed'}), row(7, {dueDate:future}),
  row(8, {assignmentType:'course_bound'}), row(9, {dueDate:null})
]
const pending = '待批改', ended = '已结束'
const labels = { '待批改':'warning','已结束':'secondary','草稿':'warning','定时发布':'warning','已发布':'success','长期':'info' }
const done = {submittedCount:3, gradedCount:3, ungradedCount:0}
const open = {submittedCount:3, gradedCount:1, ungradedCount:2}
const answers = [done, open, {submittedCount:2,gradedCount:1}, {submittedCount:0,gradedCount:0}]
const expected = [ended,pending,pending,ended]
const normal = {page:'1',size:'10',courseId:'51'}
function gate() {
  let release
  const wait = new Promise(resolve => { release = resolve })
  return {wait,release}
}
async function main() {
  const exe = process.env.CHROMIUM_EXECUTABLE
  const bin = !exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch(exe ? {executablePath:exe,headless:true} : {executablePath:await bin.executablePath(),args:bin.args,headless:true})
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const root = page.locator('main.flex-1')
  const titles = root.locator('h3.font-bold')
  const errors = []
  let count = 0, stats = [], lists = [], details = [], reply, dataset, detailGate, failList = false
  const frames = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  const settle = async () => { await frames(); await page.waitForTimeout(150); await frames() }
  async function until(predicate) {
    for (let i = 0; i < 240; ++i) {
      if (await predicate()) return
      await page.waitForTimeout(30)
    }
    throw new Error('Condition not reached')
  }
  async function visit(data, route = '/teacher/courses/51/assignments', holdDetail = false) {
    stats = []; lists = []; details = []; dataset = data
    detailGate = holdDetail ? gate() : null
    reply = (i) => answers[i % answers.length]
    await page.goto(origin + route, {waitUntil:'domcontentloaded'})
    await root.getByText(data[0].title,{exact:true}).waitFor()
    await settle()
  }
  function group(label) {
    assert.deepEqual(errors, [])
    assert.equal(stats.filter(r=>!r.sent).length,0,'unreleased stats response')
    console.log('PASS', label, 'lists', lists.length, 'statistics GETs', stats.length)
    ++count
  }
  async function badges(texts, first = 0) {
    await until(async () => (await titles.count()) === texts.length)
    await frames()
    const actual = await titles.evaluateAll(els => els.map(el => {
      const badge = el.nextElementSibling
      return [el.innerText,badge.innerText,Array.from(badge.classList).find(s=>s.startsWith('glass-tint-'))]
    }))
    assert.deepEqual(actual,texts.map((s,i) => ['Exercise '+(first+i),s,'glass-tint-'+labels[s]]))
  }
  // Number of rerenders can vary; old Vue calls twice per row even on a single render.
  function holds(from, to, batch = stats) {
    const indices = Array.from({length:to-from},(_,i)=>i+from)
    assert.deepEqual([...new Set(batch.map(r=>r.i))].sort((a,b)=>a-b), indices)
    for (const i of indices) {
      const n = batch.filter(r=>r.i===i).length
      assert.ok(before ? n >= reads : n === reads, 'row '+i+' requested '+n+' times')
    }
  }
  async function resolveAll(requests = stats, callback = reply) {
    const batch = requests.filter(r=>!r.sent)
    for (const r of batch) { r.sent = true; r.gate.release(callback(r.i, r.index)) }
    await Promise.all(batch.map(r=>r.done.wait))
    await settle()
    assert.deepEqual(errors, [])
  }
  async function drain(callback = reply) {
    for (let i=0; i<5 && stats.some(r=>!r.sent); ++i) await resolveAll(stats,callback)
    assert.ok(stats.every(r=>r.sent))
  }
  async function choose(i, label) {
    await root.locator('button.ui-pill--select').nth(i).click()
    await page.locator('.ui-popover-menu').getByRole('button', {name:label, exact:true}).click()
  }
  async function checkList(queries) {
    await until(() => lists.length >= queries.length)
    await titles.first().waitFor()
    await settle()
    assert.deepEqual(lists,queries)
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
      const {origin: host, pathname: p, searchParams} = new URL(req.url())
      if (req.method() !== 'GET') { errors.push(req.method() + ' ' + p); return route.abort() }
      if (host !== origin) { errors.push('Unexpected origin '+host); return route.abort() }
      if (!p.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(p) ? '.' + p : 'index.html')
        return file.startsWith(dist + path.sep) ? route.fulfill({ path: file }).catch(() => route.abort()) : route.abort()
      }
      const ok = data => route.fulfill({json:{code:200, data, message:'Success'}})
      if (p === '/api/users/profile') return ok({id:'12',username:'Fixture Teacher',role:'TEACHER'})
      if (p === '/api/courses') return ok({items:courses,page:1,size:100,total:2,totalPages:1})
      if (p === '/api/courses/51') {
        details.push(p)
        if (detailGate) await detailGate.wait
        return ok(courses[0])
      }
      if (p === '/api/assignments') {
        const query = Object.fromEntries(searchParams)
        lists.push(query)
        if (failList) return route.fulfill({status:503,json:{message:"Fixture list unavailable"}})
        const page = +query.page, size = +query.size
        return ok({items:dataset.slice((page-1)*size,page*size), total:dataset.length,
          page, size, totalPages:Math.ceil(dataset.length/size)})
      }
      const hit = p.match(/^\/api\/assignments\/(\d+)\/submission-stats$/)
      if (hit) {
        const i = Number(hit[1]) - 5100
        const entry = {i,index:stats.length,gate:gate(),done:gate()}
        stats.push(entry)
        const body = await entry.gate.wait
        try {
          if (body === 503) await route.fulfill({status:503,json:{message:'Fixture unavailable'}})
          else await ok({assignmentId:Number(hit[1]),courseId:51,totalEnrolled:10,...body})
        } finally { entry.done.release() }
        return
      }
      if (/^\/api\/(assignments|courses|grades|submissions)\//.test(p)) errors.push('Unexpected '+p)
      return ok(/unread.*count/i.test(p) ? 0 : [])
    })

    const courseQuery = {page:'1',size:'10'}
    const textAt = (n,first=0) => Array.from({length:n},(_,i) => expected[(first+i)%4])
    const reading = n => Array(n).fill(pending)

    await visit(allPast)
    await checkList([courseQuery])
    await badges(reading(10))
    holds(0,10)
    console.log('First page pending statistic GETs',stats.length)
    await drain()
    await badges(textAt(10))
    holds(0,10)
    group('10 expired assignments, text and tint')
    let n=stats.length
    await root.locator('button.pg-btn').nth(2).click()
    await checkList([courseQuery,{page:'2',size:'10'}])
    await badges(reading(10),10)
    holds(10,20,stats.slice(n))
    await drain()
    await badges(textAt(10,10),10)
    assert.equal(await root.locator('.pg-current').innerText(),'2')
    holds(10,20,stats.slice(n))
    group('page two')
    n=stats.length
    await choose(2,'20')
    await checkList([courseQuery,{page:'2',size:'10'},{page:'1',size:'20'}])
    await badges(textAt(20))
    assert.equal(stats.length,n)
    group('page size 20, all already cached')
    await choose(2,'50')
    await checkList([courseQuery,{page:'2',size:'10'},{page:'1',size:'20'},{page:'1',size:'50'}])
    await badges([...textAt(20),...reading(30)])
    holds(20,50,stats.slice(n))
    await drain()
    await badges(textAt(50))
    holds(20,50,stats.slice(n))
    group('page size 50, 30 uncached rows')

    const other = ['草稿','定时发布',ended,'已发布','长期','已发布']
    await visit(mixed,'/teacher/assignments',true)
    await checkList([normal])
    await badges([...reading(4),...other])
    holds(0,4)
    await drain()
    await badges([...expected,...other])
    holds(0,4)
    n=stats.length
    detailGate.release()
    await checkList([normal,normal])
    await badges([...expected,...other])
    assert.equal(stats.length,n)
    group('ordinary entry, final labels incl. dueAt and computed counts; warm reread')
    dataset=[row(0,{courseId:'52',status:'draft',id:'5200'})]
    await choose(0,'Course B')
    await checkList([normal,normal,{...normal,courseId:'52'}])
    await badges(['草稿'])
    dataset=mixed
    await choose(0,'Course A')
    await checkList([normal,normal,{...normal,courseId:'52'},normal])
    await badges([...expected,...other])
    assert.equal(stats.length,n)
    group('course switch and return use successful cache')

    await visit([row(0)])
    await checkList([courseQuery])
    holds(0,1)
    await drain(()=>503)
    await badges([pending])
    n=stats.length
    await settle()
    assert.equal(stats.length,n)
    group('all stats 503, pending placeholder, no retry loop')
    failList=true
    await choose(1,'全部')
    await checkList([courseQuery,courseQuery])
    await page.getByText('Fixture list unavailable',{exact:true}).first().waitFor()
    failList=false
    await badges([pending])
    holds(0,1,stats.slice(n))
    await drain()
    await badges([ended])
    holds(0,1,stats.slice(n))
    group('failed list refresh retains the same row and allows retry')

    await visit([row(0)],'/teacher/assignments',true)
    await checkList([normal])
    holds(0,1)
    n=stats.length
    detailGate.release()
    await checkList([normal,normal])
    await badges([pending])
    holds(0,1,stats.slice(n))
    await resolveAll(stats.slice(n),()=>done)
    await badges([ended])
    await resolveAll(stats.slice(0,n),()=>503)
    await badges([ended])
    group('same ID after list replacement is independent; previous failure stays harmless')

    await visit([row(0)])
    await checkList([courseQuery])
    holds(0,1)
    n=stats.length
    await choose(1,'全部')
    await checkList([courseQuery,courseQuery])
    holds(0,1,stats.slice(n))
    await resolveAll(stats.slice(0,n),()=>open)
    await badges([pending])
    await resolveAll(stats.slice(n),()=>done)
    await badges([ended])
    group('same ID reselected while pending; later result preserved')

    await visit([row(0)])
    await checkList([courseQuery])
    holds(0,1)
    n=stats.length
    await choose(1,'全部')
    await checkList([courseQuery,courseQuery])
    holds(0,1,stats.slice(n))
    await resolveAll(stats.slice(n),()=>done)
    await badges([ended])
    await resolveAll(stats.slice(0,n),()=>open)
    await badges([latest?ended:pending])
    group(latest?'late old success cannot replace new success':'historical late old success overwrites separate list object')

    if (!before) {
      // An older usable result is still displayed while a newer read is pending.
      await visit([row(0)]);await checkList([courseQuery]);holds(0,1)
      const older=stats.slice()
      await choose(1,'全部');await checkList([courseQuery,courseQuery])
      const newer=stats.slice(older.length);holds(0,1,newer)
      await resolveAll(older,()=>done);await badges([ended])
      await resolveAll(newer,()=>open);await badges([pending])
      group('old success shown while waiting, newer success can reopen badge')

      // Same ID refresh, interleaved with an unrelated row. While row 0 waits,
      // row 1 must still accept its own latest result and keep the successful cache.
      await visit([row(0),row(1)])
      await checkList([courseQuery]);holds(0,2)
      await resolveAll(stats.filter(r=>r.i===1),()=>done)
      await badges([pending,ended])
      const first=stats.filter(r=>r.i===0)
      await choose(1,'全部');await checkList([courseQuery,courseQuery])
      const second=stats.filter(r=>r.i===0&&!first.includes(r))
      assert.equal(second.length,1);assert.equal(stats.filter(r=>r.i===1).length,1)
      await resolveAll(second,()=>503)
      await badges([pending,ended])
      await resolveAll(first,()=>done)
      await badges([ended,ended])
      const start=stats.length
      await choose(1,'全部');await checkList([courseQuery,courseQuery,courseQuery])
      const retry=stats.slice(start)
      assert.equal(retry.length,0)
      await drain(()=>done)
      await badges([ended,ended])
      group('newer failure retains late old successful fallback and independent cached row')
    }

    await visit([row(0)])
    await checkList([courseQuery])
    holds(0,1)
    await drain((i,index)=>index===0?503:done)
    await badges([before?ended:pending])
    group('single intermittent 503, remaining duplicates succeed only on older build')
    const m=stats.length
    await choose(1,'全部')
    await checkList([courseQuery,courseQuery])
    if (before) assert.equal(stats.length,m)
    else {
      // Pinia can expose the old row again when loading ends, then install a
      // new row with the same ID. Both are eligible after an uncached failure.
      const retry = stats.slice(m)
      assert.ok(retry.length >= 1 && retry.length <= 2 && retry.every(r=>r.i===0))
    }
    await drain(()=>done)
    await badges([ended])
    group('explicit refresh after intermittent 503')
    console.log('PASS', count, 'groups;', errors.length, 'unexpected requests or page errors')
  } catch (e) {
    console.error({lists,details,stats:stats.map(r=>[r.i,r.sent]),errors,body:(await root.innerText({timeout:2000}).catch(() => '')).slice(0,650)})
    throw e
  } finally { await browser.close() }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
