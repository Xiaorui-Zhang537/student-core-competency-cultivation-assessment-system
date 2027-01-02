// Compiled teacher/admin page, real html2canvas + jsPDF and downloaded file; synthetic intercepted reads only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { inflateSync } = require('node:zlib')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3] || 'after', after = mode === 'after'
const options = process.argv.slice(4), compact = options.includes('--compressed')
// Optional offline layout-parity fixture; no extra hosted browser pass.
const longSection = options.includes('--long-section')
const selectedTests = options.filter(arg => !['--compressed', '--long-section'].includes(arg))
assert.ok(!longSection || compact, 'long-section checks apply to the current compressed report')
const cases = [['TEACHER','switch'], ['ADMIN','switch-back'], ['TEACHER','retry'], ['TEACHER','leave-render']]
assert.ok(selectedTests.every(name => cases.some(([, test]) => name === test)), 'unknown report case')
const origin = 'http://127.0.0.1:39802'
assert.ok(['before', 'after'].includes(mode))
function deferred() { let open; const wait = new Promise(resolve => { open = resolve }); return { open, wait } }
async function run(browser, role, test) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true, reducedMotion: 'reduce' })
  const page = await ctx.newPage(), errors = [], writes = [], downloads = [], reads = []
  const pending = deferred(), release2 = deferred()
  // Fix the visible report timestamp so independent baseline/candidate PDF renders are comparable.
  if (process.env.REPORT_SAMPLE_PDF) await page.clock.setFixedTime(new Date('2026-02-03T12:00:00Z'))
  page.setDefaultTimeout(16000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('download', d => downloads.push(d))
  const courses = [70, 71].map(id => ({ id: String(id), title: 'Course ' + id }))
  const profile = { id: 42, nickname: 'Demo learner' }
  const button = page.getByRole('button', { name: 'Export Report', exact: true })
  const pick = async (from, to) => {
    await page.getByRole('main').getByRole('button', { name: from, exact: true }).first().click()
    await page.locator('.ui-popover-menu').getByRole('button', { name: to, exact: true }).click()
  }
  const startReport = async () => {
    const read = page.waitForRequest(r => new URL(r.url()).searchParams.get('size') === '10000')
    await Promise.all([read, button.click()])
  }
  const isFrame = 'iframe[aria-hidden="true"][style*="-100000"]'
  try {
    await page.addInitScript(() => {
      if (window !== window.top) return
      localStorage.setItem('token', 'fixture-token')
      localStorage.setItem('locale', 'en-US')
      window.EventSource = class { addEventListener() {} close() {} }
      window.reportContents = []
      // Observe the actual fixed-width print DOM before html2canvas rasterizes it.
      new MutationObserver(records => {
        for (const record of records) for (const n of record.addedNodes) {
          if (n instanceof HTMLIFrameElement && n.style.left === '-100000px') {
            const d = n.contentDocument
            window.reportContents.push({
              canvasSizes: [],
              header: d?.querySelector('#export-header h1')?.textContent,
              rows: Array.from(d?.querySelectorAll('.export-section tbody tr td:first-child') || [], c => c.textContent.trim()),
            })
            if (window.leaveDuringRender) {
              window.leaveDuringRender = false
              document.querySelector('main nav a[href="/teacher/courses"]').click()
            }
          }
        }
      }).observe(document, { childList: true, subtree: true })
      const original = HTMLCanvasElement.prototype.toDataURL
      HTMLCanvasElement.prototype.toDataURL = function (...args) {
        if (window.failNextPng && args[0] === 'image/png') {
          window.failNextPng = false
          throw new Error('Fixture: raster export unavailable')
        }
        if (args[0] === 'image/png') {
          window.reportContents.at(-1)?.canvasSizes.push([this.width, this.height])
        }
        return original.apply(this, args)
      }
    })
    await page.routeWebSocket('**/*', ws => ws.close())
    await page.route('**/*', async rt => {
      const req = rt.request(), u = new URL(req.url()), key = u.pathname
      if (req.method() !== 'GET') { writes.push(req.method() + ' ' + key); return rt.abort() }
      if (u.origin !== origin) return rt.abort()
      if (!key.startsWith('/api/')) {
        const f = path.resolve(dist, path.extname(key) ? '.' + key : 'index.html')
        return f.startsWith(dist + path.sep) ? rt.fulfill({ path: f }) : rt.abort()
      }
      const ok = data => rt.fulfill({ json: { code: 200, data } })
      if (key === '/api/users/profile') return ok({ id: 9, username: 'demo', role })
      if (key === '/api/teachers/students/42') return ok(profile)
      if (key === '/api/teachers/students/42/courses') return ok(courses)
      if (key === '/api/admin/people/students/42') return ok({ student: profile, courses, recentEvents: [] })
      if (key === '/api/teachers/students/42/activity') return ok({ recentEvents: [] })
      if (key === '/api/grades/student/42/page') {
        const full = u.searchParams.get('size') === '10000', course = u.searchParams.get('courseId')
        if (full) {
          const n = reads.push([u.searchParams.get('page'), course])
          if (n === 1 && test.startsWith('switch')) await pending.wait
          if (after && n === 2 && test === 'switch-back') await release2.wait
        }
        const items = Array.from({ length: full ? 19 : 1 }, (_, i) => ({
          id: i + 1, courseId: Number(course), courseTitle: 'Course ' + course, score: i + 50,
          teacherName: full && longSection && i < 18 ? 'Demo teacher '.repeat(12).trim() : 'Demo teacher', gradedAt: '2026-02-02', isPublished: true,
          assignmentTitle: (full ? 'Export-' : 'Screen-') + course + '-' + (i + 1),
        }))
        return ok({ items, total: items.length, totalPages: 1 })
      }
      return ok(/unread.*count/i.test(key) ? 0 : key.endsWith('/history') ? { items: [], total: 0 } : {})
    })
    await page.goto(origin + '/' + role.toLowerCase() + '/students/42?courseId=70')
    await page.getByText('Screen-70-1', { exact: true }).waitFor()
    if (role === 'TEACHER') await pick('All courses', 'Course 70')
    await page.getByRole('main').getByRole('button', { name: 'Course 70', exact: true }).first().waitFor()
    const getFile = async (promise, course) => {
      const d = await promise
      assert.equal(d.suggestedFilename(), 'Demo learner_report.pdf')
      assert.equal(await d.failure(), null)
      const bytes = fs.readFileSync(await d.path())
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
      assert.match(bytes.subarray(-32).toString(), /%%EOF\s*$/)
      const pdf = bytes.toString('latin1'), pages = (pdf.match(/\/Type \/Page\b/g) || []).length
      assert.ok(pages >= 2)
      const contents = [...pdf.matchAll(/\/Contents\s+(\d+)\s+0\s+R/g)]
      assert.equal(contents.length, pages)
      const painted = new Set(), drawsPerPage = []
      for (const [, ref] of contents) {
        const stream = pdf.match(new RegExp('(?:^|\\n)' + ref + ' 0 obj\\s*<<([^>]+)>>\\s*stream\\r?\\n'))
        assert.ok(stream)
        const start = stream.index + stream[0].length, len = Number(stream[1].match(/\/Length\s+(\d+)/)[1])
        const data = bytes.subarray(start, start + len)
        const ops = (stream[1].includes('FlateDecode') ? inflateSync(data) : data).toString('latin1')
        const images = [...ops.matchAll(/\/(I\d+) Do\b/g)].map(m => m[1])
        assert.ok(images.length, 'each page must actually paint report content')
        drawsPerPage.push(images.length)
        for (const id of images) painted.add(id)
      }
      assert.equal(painted.size, 5, 'header, insight, evidence, and two disjoint grade sections')
      if (after && test === 'switch' && process.env.REPORT_SAMPLE_PDF) fs.writeFileSync(process.env.REPORT_SAMPLE_PDF, bytes)
      const [snapshot] = await page.evaluate(() => window.reportContents.slice(-1))
      assert.match(snapshot.header, /Demo learner/)
      assert.deepEqual(snapshot.rows, Array.from({ length: 19 }, (_, i) => 'Export-' + course + '-' + (i + 1)))
      if (compact) {
        // Check this 19-row synthetic report, not an absolute limit on real reports.
        if (longSection) {
          assert.ok(pages > 2 && drawsPerPage.reduce((a, b) => a + b, 0) > painted.size,
            'an oversized grade section must be drawn on multiple pages')
        } else {
          assert.equal(pages, 2)
          assert.deepEqual(drawsPerPage, [3, 2], 'draw all five distinct sections once, without repeating or clipping a grade section')
        }
        const boxes = [...pdf.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map(m => m[1].trim().split(/\s+/).map(Number))
        assert.deepEqual(boxes, Array.from({ length: pages }, () => [0, 0, 595.28, 841.89]))
        const sizes = [...pdf.matchAll(/\/Subtype \/Image\b/g)].map(m => {
          const dict = pdf.slice(m.index, pdf.indexOf('stream', m.index))
          assert.match(dict, /\/Filter\s+\/FlateDecode\b/)
          assert.match(dict, /\/ColorSpace\s+\/DeviceRGB\b/)
          assert.match(dict, /\/BitsPerComponent\s+8\b/)
          return ['Width', 'Height'].map(key => Number(dict.match(new RegExp('/' + key + '\\s+(\\d+)'))[1]))
        })
        assert.equal(sizes.length, 5)
        assert.deepEqual(sizes, snapshot.canvasSizes, 'embedded images must keep every captured pixel')
        assert.ok(sizes.every(([w]) => w === 1360), 'preserve 2x print resolution')
        const rawBytes = sizes.reduce((sum, [w, h]) => sum + w * h * 3, 0)
        assert.ok(bytes.length < rawBytes / 2, 'download must be under half of its raw RGB size')
      }
      return { pages, bytes: bytes.length }
    }
    let artifact, leaked, stale
    if (test.startsWith('switch')) {
      await startReport()
      await pick('Course 70', 'Course 71')
      if (test === 'switch-back') await pick('Course 71', 'Course 70')
      if (after && test === 'switch-back') await startReport()
      const staleDownload = after ? undefined : page.waitForEvent('download')
      const completed = page.waitForResponse(r => r.url().includes('size=10000'))
      pending.open(); await (await completed).finished()
      if (!after) await getFile(staleDownload, '70')
      // The earlier request cannot create its print DOM, save a file, or clear the newer busy button.
      if (after && test === 'switch-back') {
        assert.equal(await button.isDisabled(), true)
        assert.equal(await page.evaluate(() => window.reportContents.length), 0)
      }
      stale = downloads.length
      const positive = page.waitForEvent('download')
      if (after && test === 'switch-back') release2.open()
      else await button.click()
      artifact = await getFile(positive, test === 'switch-back' ? '70' : '71')
      assert.equal(downloads.length, after ? 1 : 2)
      assert.equal(await page.evaluate(() => window.reportContents.length), after ? 1 : 2)
    } else if (test === 'leave-render') {
      await page.evaluate(() => { window.leaveDuringRender = true })
      const oldDownload = after ? undefined : page.waitForEvent('download')
      await button.click()
      await page.waitForURL('**/teacher/courses')
      if (!after) await getFile(oldDownload, '70')
      await page.locator(isFrame).waitFor({ state: 'detached' })
      stale = downloads.length
      assert.equal(stale, after ? 0 : 1)
      await page.goBack()
      await page.getByText('Screen-70-1', { exact: true }).waitFor()
      await pick('All courses', 'Course 70')
      const positive = page.waitForEvent('download')
      await button.click(); artifact = await getFile(positive, '70')
      assert.equal(downloads.length, after ? 1 : 2)
    } else {
      await page.evaluate(() => { window.failNextPng = true })
      await button.click()
      await page.getByText('Fixture: raster export unavailable', { exact: true }).first().waitFor()
      leaked = await page.locator(isFrame).count()
      assert.equal(leaked, after ? 0 : 1)
      assert.equal(downloads.length, 0)
      const positive = page.waitForEvent('download')
      await button.click(); artifact = await getFile(positive, '70')
    }
    assert.deepEqual(reads, [['1', '70'], ['1', test === 'switch' ? '71' : '70']])
    assert.equal(await page.locator(isFrame).count(), after || test !== 'retry' ? 0 : 1)
    assert.deepEqual(errors, []); assert.deepEqual(writes, [])
    console.log(JSON.stringify({ mode, role, test, stale, leaked, reads, artifact }))
  } finally { pending.open(); release2.open(); await ctx.close() }
}
;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, args: ['--no-sandbox'] })
  try {
    for (const [role, name] of cases)
      if (!selectedTests.length || selectedTests.includes(name)) await run(browser, role, name)
  } finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
