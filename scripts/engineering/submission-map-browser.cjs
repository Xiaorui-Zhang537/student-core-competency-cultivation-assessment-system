// Opt-in, synthetic SPA journey. Use built assets only; no live auth, API, model or DB.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')
const dist = path.resolve(process.argv[2])
assert(fs.existsSync(path.join(dist, 'index.html')))
const origin = 'http://127.0.0.1:38917'
const gate = () => {
  let release
  const promise = new Promise(resolve => { release = resolve })
  return { promise, release, held: false }
}
async function main() {
  const bin = (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch({ executablePath: await bin.executablePath(), args: bin.args, headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1280, height: 850 } })
  page.setDefaultTimeout(35000)
  const root = page.locator('main.flex-1')
  const text = value => value.startsWith('Work ') ? root.getByRole('heading', { name: value, exact: true }) : root.getByText(value, { exact: true })
  const btn = (scope, name) => scope.getByRole('button', { name, exact: true })
  const card = root.locator('main').filter({ has: page.getByText('Work 1', { exact: true }) })
  const errors = [], statuses = [], posts = []
  const readback = gate(), late = gate()
  const answer = 'Fixture answer'
  let listed = 0, grades = 0, dashboard = 0, status = null
  const assignment = id => ({ id, title: 'Work ' + id, courseTitle: 'Class 101', maxScore: 100,
    status: 'published', dueDate: id === 11 ? '2031-05-05T12:01:00Z' : '2099-05-05T12:01:00Z' })
  const record = (id, state) => state ? { id: id + 90, studentId: 12, assignmentId: id,
    content: answer, status: state, submittedAt: '2030-01-02T12:00:00Z' } : null
  const wait = async (predicate, label) => {
    for (let i = 0; i < 550; i++) {
      if (predicate()) return
      await page.waitForTimeout(50)
    }
    throw Error('missing: ' + label)
  }
  page.on('pageerror', err => errors.push(err.message))
  try {
    await page.addInitScript(host => {
      if (location.origin !== host) return
      localStorage.setItem('locale', 'zh-CN')
      localStorage.setItem('token', 'synthetic-only')
      window.EventSource = class { addEventListener() {} close() {} }
    }, origin)
    await page.routeWebSocket('**/*', ws => ws.close())
    await page.route('**/*', async route => {
      const req = route.request()
      const { origin: host, pathname: p } = new URL(req.url())
      if (host !== origin) return route.abort()
      const ok = data => route.fulfill({ json: { code: 200, message: 'Success', data } })
      if (req.method() === 'POST' && p === '/api/assignments/1/submit') {
        posts.push(req.postDataJSON().content)
        status = 'submitted'
        return ok(record(1, status))
      }
      if (req.method() !== 'GET') {
        errors.push(req.method() + ' ' + p)
        return route.abort()
      }
      if (!p.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(p) ? '.' + p : 'index.html')
        return file.startsWith(dist + path.sep) ? route.fulfill({ path: file }).catch(() => route.abort()) : route.abort()
      }
      if (p === '/api/users/profile') return ok({ id: '12', username: 'SyntheticStudent', role: 'STUDENT' })
      if (p === '/api/students/my-courses/paged') return ok({ items: [{ id: 101, title: 'Class 101' }], total: 1 })
      if (p === '/api/students/assignments') {
        const items = (++listed === 3 ? [21] : [1, 2, 3]).map(assignment)
        return ok({ items, total: items.length, totalPages: 1 })
      }
      if (p === '/api/students/dashboard') {
        dashboard++
        return ok({ pendingAssignments: [11, 12, 13, 14].map(assignment),
          recentCourses: [{ id: 101, title: 'Class 101' }], recentGrades: [] })
      }
      if (p === '/api/assignments/1') return ok(assignment(1))
      if (p === '/api/grades/student/12/assignment/1') {
        grades++
        return ok(status === 'graded' ? { score: 91, feedback: 'Fixture feedback' } : null)
      }
      const id = Number(p.match(/^\/api\/assignments\/(\d+)\/submission$/)?.[1])
      if (id) {
        statuses.push(id)
        if (id === 1 && status === 'submitted' && !readback.held) {
          readback.held = true
          await readback.promise
        }
        if (id === 21) { late.held = true; await late.promise }
        return ok(record(id, id === 1 ? status : ({ 2: 'submitted', 3: 'graded', 12: 'submitted', 13: 'graded', 21: 'submitted' })[id]))
      }
      return ok(/unread.*count/i.test(p) ? 0 : [])
    })
    await page.goto(origin + '/student/assignments', { waitUntil: 'domcontentloaded' })
    await text('共 3 条').waitFor()
    await card.getByText('待提交', { exact: true }).waitFor()
    assert.equal(statuses.length, 6)
    console.log('PASS initial list x3, status GETs', statuses.length)
    await btn(card, '提交').click()
    const field = root.locator('textarea').first()
    await field.waitFor()
    await wait(() => grades === 1, 'initial grade lookup')
    await field.fill(answer)
    await btn(root, '提交作业').click()
    await wait(() => readback.held, 'held submit follow-up')
    await text('已提交').first().waitFor()
    assert.deepEqual(posts, [answer])
    assert.equal(await field.inputValue(), answer)
    console.log('PASS submitted while readback held, synthetic POSTs', posts.length)
    readback.release()
    await btn(root, '提交作业').waitFor()
    await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(b =>
      b.textContent.trim() === '提交作业' && !b.disabled))
    await btn(page, '我的作业').first().click()
    await text('共 3 条').waitFor()
    await card.getByText('已提交', { exact: true }).waitFor()
    assert.equal(statuses.length, 14)
    console.log('PASS return to list, submitted row retained, status GETs', statuses.length)
    status = 'graded'
    await btn(card, '查看').click()
    await text('Fixture feedback').waitFor()
    await text('91.0').waitFor()
    await text('已评分').first().waitFor()
    assert.equal(await field.inputValue(), answer)
    assert.equal(grades, 2)
    console.log('PASS graded detail and feedback, grade GETs', grades)
    await btn(page, '我的作业').first().click()
    await wait(() => late.held, 'delayed list lookup')
    await page.clock.setFixedTime(new Date('2031-05-05T12:00:00Z'))
    await btn(page, '工作台').first().click()
    await wait(() => statuses.includes(14), 'dashboard reads')
    await text('Work 11').waitFor()
    await text('Work 14').waitFor()
    for (const id of [12, 13]) await text('Work ' + id).waitFor({ state: 'hidden' })
    console.log('PASS dashboard shows pending 11 and 14 only')
    await page.clock.setFixedTime(new Date('2031-05-05T12:02:00Z'))
    assert(await text('Work 11').isVisible())
    late.release()
    await text('Work 11').waitFor({ state: 'hidden' })
    assert(await text('Work 14').isVisible())
    console.log('PASS unrelated delayed list success refreshes overdue filter')
    assert.deepEqual(statuses.sort((a,b) => a - b), [1,1,1,1,1,1,1,2,2,2,2,3,3,3,3,11,12,13,14,21])
    assert.deepEqual([listed, dashboard, grades, posts.length], [3, 1, 2, 1])
    assert.deepEqual(errors, [])
    console.log('PASS status GETs', statuses.length, 'byId', statuses.join(','), 'page errors', errors.length)
  } catch (err) {
    console.error('FAIL', page.url(), { listed, dashboard, grades, statuses, posts, errors },
      (await root.innerText({ timeout: 1500 }).catch(() => '')).slice(0, 700))
    throw err
  } finally {
    readback.release()
    late.release()
    await browser.close()
  }
}
main().catch(err => { console.error(err); process.exitCode = 1 })
