// Local, read-only: node teacher-grading-exit.cjs <dist> before|after
// Playwright 1.65.2 + @sparticuz/chromium 158.0.1. No listening server or account needed.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const dist = path.resolve(process.argv[2])
assert(['before', 'after'].includes(process.argv[3]))
const before = process.argv[3] === 'before'
const origin = 'http://127.0.0.1:39831'
const base = '/teacher/assignments/71'
const submitted = ['submission81', 'assignment', 'summary81', 'history81', 'teacher81', 'public81', 'report81']
const unsubmitted = ['teacher81', 'public81', 'assignment', 'ungraded81', 'report81']
const second = submitted.map(key => key.replace('81', '82'))
const assignment = { id: 71, title: 'Fixture assignment', courseId: 51, courseName: 'Class 51', dueDate: '2099-01-01T16:30:00', maxScore: 100 }
const profile = id => ({ id, name: 'Student ' + id, nickname: 'Student ' + id })
const submission = id => ({
  id: id - 50, studentId: id, studentName: 'Student ' + id, assignmentId: 71,
  content: 'Classwork ' + id, submittedAt: '2026-11-01T11:00:00', status: 'submitted'
})
const history = id => [{ id: id + 10, graderName: 'Fixture teacher', score: id, gradedAt: '2026-11-02T11:00:00', status: 'published', feedback: 'Feedback ' + id }]

async function main() {
  const bin = (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch({ executablePath: await bin.executablePath(), args: bin.args, headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(18000)
  const errors = []
  const root = page.locator('main.flex-1')
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  let gate, opts, calls, reports
  const until = async (fn, label) => {
    for (let i = 0; i < 360; i++) {
      if (fn()) return
      await page.waitForTimeout(40)
    }
    throw Error('Missing ' + label)
  }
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
      const { origin: host, pathname: p, searchParams } = new URL(req.url())
      if (host !== origin) return route.abort()
      if (!p.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(p) ? '.' + p : 'index.html')
        return file.startsWith(dist + path.sep) ? route.fulfill({ path: file }).catch(() => route.abort()) : route.abort()
      }
      if (req.method() !== 'GET') {
        errors.push('unexpected ' + req.method() + ' ' + p)
        return route.abort()
      }
      const ok = data => route.fulfill({ json: { code: 200, message: 'Success', data } })
      const read = async (key, data) => {
        calls.push(key)
        if (gate && gate.key === key && !gate.request) {
          gate.request = req
          await gate.promise
        }
        if (key === opts.fail && calls.filter(v => v === key).length === 1) {
          return route.fulfill({ status: 503, json: { message: 'Fixture unavailable' } })
        }
        return ok(data)
      }
      if (p === '/api/users/profile') return ok({ id: '12', username: 'SyntheticTeacher', role: 'TEACHER' })
      if (p === '/api/assignments/71') return read('assignment', assignment)
      if (p === '/api/assignments/71/submissions') return ok({ items: (opts.noSubmission ? [82] : [81, 82]).map(submission) })
      if (p === '/api/assignments/71/submission-stats') return ok({ totalEnrolled: 2, submittedCount: opts.noSubmission ? 1 : 2 })
      if (p === '/api/courses/51/students') return ok({ items: [81, 82].map(profile) })
      if (p === '/api/grades/assignment/71/page') return ok({ items: [] })
      for (const id of [81, 82]) {
        if (p === '/api/submissions/' + (id - 50)) return read('submission' + id, submission(id))
        if (p === '/api/submissions/' + (id - 50) + '/grade') return read('summary' + id, { grade_id: id + 10, status: 'published' })
        if (p === '/api/grades/' + (id + 10) + '/history') return read('history' + id, history(id))
        if (p === '/api/teachers/students/' + id) return read('teacher' + id, profile(id))
        if (p === '/api/users/' + id + '/profile') return read('public' + id, { id, mbti: 'ISTJ' })
      }
      if (p === '/api/grades/student/81/assignment/71') return read('ungraded81', null)
      if (p === '/api/ability/teacher/report/latest') {
        reports.push(Object.fromEntries(searchParams))
        return read('report' + searchParams.get('studentId'), null)
      }
      if (process.env.TRACE) console.log('shell', p)
      return ok(/unread.*count/i.test(p) ? 0 : [])
    })
    const run = async (name, options = {}) => {
      opts = options
      calls = []
      reports = []
      gate = opts.hold ? { key: opts.hold } : null
      if (gate) gate.promise = new Promise(resolve => { gate.release = resolve })
      const sequence = opts.expect || (opts.noSubmission ? unsubmitted : submitted)
      const start = opts.noSubmission ? '/students/81/grade' : '/submissions/31/grade'
      await page.goto(origin + base + start, { waitUntil: 'domcontentloaded' })
      const visible = text => root.getByText(text, { exact: true }).first().waitFor()
      const latest = async id => {
        await until(() => calls.includes('report' + id), 'report' + id)
        await settle()
        await visible(id === 81 && opts.fail === 'teacher81' ? '81' : 'Student ' + id)
        await visible('MBTI · ISTJ')
        if (!(id === 81 && (opts.noSubmission || opts.fail === 'history81'))) await visible('Feedback ' + id)
      }
      const firstParams = { studentId: '81', courseId: '51', assignmentId: '71', ...(opts.noSubmission ? {} : { submissionId: '31' }) }
      if (!gate) {
        await latest(81)
        assert.deepEqual(calls, sequence)
        assert.deepEqual(reports, [firstParams])
        console.log('PASS', name, calls.join(' '))
      } else {
        await until(() => gate.request, gate.key)
        const cut = sequence.indexOf(gate.key) + 1
        assert.ok(cut)
        assert.deepEqual(calls, sequence.slice(0, cut))
        await root.locator('nav span.cursor-pointer').last().click()
        await page.waitForURL(origin + base + '/submissions')
        const row = root.getByText('Student 82', { exact: true }).first()
        await row.waitFor()
        await row.locator('xpath=ancestor::*[.//button][1]').getByRole('button').click()
        await page.waitForURL(origin + base + '/submissions/32/grade')
        await latest(82)
        assert.deepEqual(calls, [...sequence.slice(0, cut), 'assignment', ...second])
        const nextParams = { studentId: '82', courseId: '51', assignmentId: '71', submissionId: '32' }
        assert.deepEqual(reports, gate.key === 'report81' ? [firstParams, nextParams] : [nextParams])
        const snapshot = await root.innerText()
        const offset = calls.length
        const response = page.waitForResponse(r => r.request() === gate.request)
        gate.release()
        const res = await response
        await res.finished()
        assert.equal(res.status(), opts.fail === opts.hold ? 503 : 200)
        const tail = before ? sequence.slice(cut) : []
        if (tail.length) await until(() => calls.length - offset >= tail.length, 'obsolete reads')
        await settle()
        assert.deepEqual(calls.slice(offset), tail)
        assert.equal(await root.innerText(), snapshot)
        console.log('PASS', name, 'follow-ups=' + tail.length, tail.join(' '))
      }
      assert.deepEqual(errors, [])
    }
    await run('active-submitted')
    await run('active-unsubmitted', { noSubmission: true })
    await run('active-teacher-retry', { noSubmission: true, fail: 'teacher81', expect: ['teacher81', 'assignment', 'ungraded81', 'teacher81', 'public81', 'report81'] })
    await run('active-public-retry', { noSubmission: true, fail: 'public81', expect: ['teacher81', 'public81', 'assignment', 'ungraded81', 'public81', 'report81'] })
    await run('active-history-failure', { fail: 'history81' })
    for (const hold of unsubmitted) await run('switch-unsubmitted-after-' + hold, { hold, noSubmission: true })
    await run('switch-failed-teacher', { noSubmission: true, hold: 'teacher81', fail: 'teacher81', expect: ['teacher81', 'assignment', 'ungraded81', 'teacher81', 'public81', 'report81'] })
    for (const hold of submitted) await run('switch-after-' + hold, { hold })
    console.log('PASS no page errors or non-GET API requests')
  } catch (error) {
    console.error({ calls, reports, errors, url: page.url(), view: (await root.innerText().catch(() => '')).slice(0, 500) })
    throw error
  } finally {
    if (gate) gate.release()
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
