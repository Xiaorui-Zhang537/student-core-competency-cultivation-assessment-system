// Normal teacher/admin page, genuine Chromium downloads with synthetic intercepted reads.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after'
assert.ok(['after', 'before'].includes(mode))
const origin = 'http://127.0.0.1:39814', header = 'assignment,course,score,teacher,graded_at,status\n'
const courses = [70, 71].map(id => ({ id: String(id), title: 'Course ' + id }))
const student = { id: 42, nickname: 'Fixture learner', mbti: 'INTJ' }
const row = { id: 3, courseId: 70, assignmentTitle: '实验, "A"\nsecond line', courseTitle: 'Course 70',
  score: 0, teacherName: 'Demo, Teacher', gradedAt: null, isPublished: true }
const rowBytes = header + '"实验, ""A""\nsecond line","Course 70",0,"Demo, Teacher","-","published"\n'
function gate() { let open; const wait = new Promise(resolve => { open = resolve }); return { open, wait } }
async function run(browser, role) {
  const admin = role === 'ADMIN'
  const ctx = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true, reducedMotion: 'reduce' })
  const p = await ctx.newPage()
  p.setDefaultTimeout(45000)
  const errors = [], writes = [], downloads = [], reads = [], profileGate = gate(), gradeGate = gate()
  const btn = p.getByRole('main').getByRole('button', {name: 'Export', exact: true})
  p.on('pageerror', e => errors.push(e.message))
  p.on('download', d => downloads.push(d))
  const gradePath = '/api/grades/student/42/page', profilePath = admin ? '/api/admin/people/students/42' : '/api/teachers/students/42'
  const download = async expected => {
    const promise = p.waitForEvent('download')
    await btn.click()
    const d = await promise
    assert.equal(d.suggestedFilename(), 'student_42_grades.csv')
    assert.equal(await d.failure(), null)
    assert.deepEqual(fs.readFileSync(await d.path()), Buffer.from(expected, 'utf8'))
  }
  const unavailable = async () => {
    if (!after) return download(header)
    assert.equal(await btn.isDisabled(), true)
    // Native disabled button must not trigger download even if focused/programmatically clicked.
    const count = downloads.length
    await btn.evaluate(el => el.click())
    assert.equal(downloads.length, count)
  }
  const pick = async (from, to) => {
    await p.getByRole('main').getByRole('button', { name: from, exact: true }).first().click()
    await p.locator('.ui-popover-menu').getByRole('button', {name: 'Course ' + to, exact: true}).click()
  }
  try {
    await p.addInitScript(() => {
      if (window !== window.top) return
      localStorage.setItem('token','fixture-token'); localStorage.setItem('locale','en-US')
      window.EventSource = class { addEventListener() {} close() {} }
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
      const csv = window.csvHandles = { urls: [], releases: [], sizes: [], types: [] }
      URL.createObjectURL = blob => {
        const url = create(blob)
        if (blob.type.startsWith('text/csv')) { csv.urls.push(url); csv.sizes.push(blob.size); csv.types.push(blob.type) }
        return url
      }
      URL.revokeObjectURL = url => { if (csv.urls.includes(url)) csv.releases.push(url); return revoke(url) }
    })
    await p.routeWebSocket('**/*', ws => ws.close())
    await p.route('**/*', async rt => {
      const u = new URL(rt.request().url()), k = u.pathname
      if (rt.request().method() !== 'GET') { writes.push(k); return rt.abort() }
      if (u.origin !== origin) return rt.abort()
      if (!k.startsWith('/api/')) {
        const f = path.resolve(dist, path.extname(k) ? '.' + k : 'index.html')
        return f.startsWith(dist + path.sep) ? rt.fulfill({path:f}) : rt.abort()
      }
      const ok = data => rt.fulfill({json:{code:200,data}})
      if (k === '/api/users/profile') return ok({id:9,username:'Demo',role})
      if (k === profilePath) { await profileGate.wait; return ok(admin ? {student,courses,recentEvents:[]} : student) }
      if (k === '/api/teachers/students/42/courses') return ok(courses)
      if (k === gradePath) {
        const n = reads.push(Object.fromEntries(u.searchParams))
        if (n === 2) { await gradeGate.wait; return rt.fulfill({status:503,json:{message:'Fixture CSV read failed'}}) }
        return ok(n === 1 ? {items:[row],total:1} : {content:[],totalElements:0})
      }
      return ok(/unread.*count/i.test(k) ? 0 : k.endsWith('/history') ? {items:[],total:0} : {})
    })
    const starting = p.waitForRequest(r => new URL(r.url()).pathname === profilePath)
    await p.goto(origin + '/' + role.toLowerCase() + '/students/42?courseId=70', {waitUntil:'domcontentloaded'})
    await starting; await btn.waitFor(); await unavailable()
    assert.equal(reads.length, 0)
    profileGate.open()
    await p.locator('tbody').getByText(row.assignmentTitle).first().waitFor()
    for (let i = 0; i < 3; i++) await download(rowBytes)
    const pending = p.waitForRequest(r => new URL(r.url()).pathname === gradePath)
    await pick(admin ? 'Course 70' : 'All courses', 71); await pending
    await unavailable()
    gradeGate.open()
    await p.locator('.toast-card').getByText('Fixture CSV read failed', {exact:true}).first().waitFor()
    await unavailable()
    const ready = p.waitForResponse(r => new URL(r.url()).pathname === gradePath && r.status() === 200)
    await pick('Course 71', 71); await (await ready).finished()
    await p.getByText('No grades yet.', {exact:true}).waitFor()
    await download(header)
    if (after) await p.waitForFunction(() => window.csvHandles.releases.length === 4)
    const { urls, releases, sizes, types } = await p.evaluate(() => window.csvHandles)
    assert.deepEqual(reads, ['70','71','71'].map(courseId => ({page:'1',size:'10',courseId})))
    assert.deepEqual(errors, []); assert.deepEqual(writes, [])
    assert.deepEqual(types, Array(after ? 4 : 7).fill('text/csv;charset=utf-8'))
    assert.equal(downloads.length, urls.length); assert.equal(new Set(urls).size, urls.length)
    assert.deepEqual(releases, after ? urls : [])
    assert.deepEqual(sizes, (after ? [rowBytes,rowBytes,rowBytes,header] : [header,rowBytes,rowBytes,rowBytes,header,header,header]).map(x => Buffer.byteLength(x)))
    console.log(JSON.stringify({mode,role,downloads:downloads.length,liveCsvUrls:urls.length-releases.length,
      initialPendingFailedDownloads:after?0:3,confirmedEmpty:true,gradeReads:reads.length,writes:writes.length}))
  } finally { profileGate.open(); gradeGate.open(); await ctx.close() }
}
;(async () => {
  const b = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try { for (const role of ['TEACHER','ADMIN']) await run(b,role) } finally { await b.close() }
})().catch(e => { console.error(e); process.exitCode=1 })
