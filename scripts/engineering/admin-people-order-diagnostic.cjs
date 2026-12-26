// Synthetic read-only fixture: node admin-people-order-diagnostic.cjs <dist> before|after
// Playwright 1.65.2, @sparticuz/chromium 158.0.1. All requests intercepted; no running server.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const dist = path.resolve(process.argv[2])
const mode = process.argv[3]
assert(['before', 'after'].includes(mode))
const before = mode === 'before'
const host = 'http://127.0.0.1:39839'
const details = p => ({
  q: p.get('keyword') || '', size: Number(p.get('size')), page: Number(p.get('page')),
  role: p.get('role') || '', status: p.get('status') || ''
})
const kpiTotals = { all: 118, student: 72, teacher: 45, disabled: 7 }
async function main() {
  const binary = (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch({ executablePath: await binary.executablePath(), args: binary.args, headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  page.setDefaultTimeout(8000)
  const holds = [], log = [], faults = []
  page.on('pageerror', e => faults.push(String(e)))
  const hold = (q, opts = {}) => {
    const entry = { q, page: 1, size: 20, status: '', role: '', ...opts }
    entry.gate = new Promise(r => { entry.release = r })
    holds.push(entry)
    return {
      async seen() {
        for (let i = 0; i < 200; i++) {
          if (entry.request) return
          await new Promise(r => setTimeout(r, 25))
        }
        throw Error('missing request: ' + JSON.stringify(entry))
      },
      async send() {
        await this.seen()
        const done = page.waitForResponse(r => r.request() === entry.request)
        entry.release()
        await (await done).finished()
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
      }
    }
  }
  const search = q => page.getByPlaceholder('搜索', { exact: true }).fill(q)
  const waitRow = text => page.locator('tbody:visible').getByText(text, { exact: true }).waitFor()
  const settled = async (q, suffix = '-all') => {
    await search(q)
    await waitRow(q + suffix)
  }
  const firstName = () => page.locator('tbody:visible tr').first().locator('td').nth(1).locator('.truncate').first().innerText()
  const kpis = async () => (await page.locator('.glass-interactive .text-3xl').allTextContents()).map(s => s.trim())
  const busy = () => page.locator('[role=status] .loading-spinner:visible').count()
  const next = () => page.locator('.pg-btn:visible').nth(2).click()
  const tab = label => page.locator('.ui-filter-bar').getByRole('button', { name: label, exact: true }).click()
  const check = (label, actual, prev, current) => {
    assert.deepEqual(actual, before ? prev : current, label)
    console.log('PASS', label, JSON.stringify(actual))
  }
  try {
    await page.addInitScript(origin => {
      if (location.origin !== origin) return
      localStorage.setItem('locale', 'zh-CN')
      localStorage.setItem('token', 'fixture-only')
      window.EventSource = class { addEventListener() {} close() {} }
    }, host)
    await page.route('**/*', async route => {
      const request = route.request()
      const { origin, pathname, searchParams } = new URL(request.url())
      if (origin !== host) return route.abort()
      if (!pathname.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html')
        return file.startsWith(dist + path.sep) ? route.fulfill({ path: file }).catch(() => route.abort()) : route.abort()
      }
      const ok = data => route.fulfill({ json: { code: 200, data } })
      if (request.method() !== 'GET') {
        faults.push('unexpected method ' + request.method() + ' ' + pathname)
        return route.abort()
      }
      if (pathname === '/api/users/profile') return ok({ id: 101, role: 'ADMIN', username: 'FixtureAdmin' })
      if (pathname !== '/api/admin/users') return ok({ items: [], total: 0, page: 1, size: 20, totalPages: 1 })
      const args = details(searchParams)
      const { q, role, size, page: p, status } = args
      log.push(args)
      const h = holds.find(h => !h.request && Object.keys(args).every(k => args[k] === h[k]))
      if (h) {
        h.request = request
        await h.gate
        if (h.fail) return route.fulfill({ status: 503, json: { code: 503, message: 'fixture error ' + q } })
      }
      const total = size === 1 ? kpiTotals[role || status || 'all'] : h ? 42 : q === 'None' ? 0 : 29
      const start = (p - 1) * size
      const label = (q || 'Initial') + '-' + (role || 'all') + (status ? '-' + status : '') + (p > 1 ? '-p' + p : '') + (h ? '-held' : '')
      const items = Array.from({ length: Math.max(0, Math.min(total - start, size)) }, (_, i) => ({
        id: start + i + 1, username: label + (i ? '#' + i : ''),
        status: status || 'active', role: role || 'student'
      }))
      return ok({ items, total, page: p, size, totalPages: Math.ceil(total / size) })
    })
    await page.goto(host + '/admin/people', {waitUntil: 'domcontentloaded'})
    await waitRow('Initial-all')
    assert.deepEqual(await kpis(), ['118','72','45','7'])
    const oldListing = hold('ListA')
    await search('ListA')
    await oldListing.seen()
    await settled('ListB')
    await oldListing.send()
    check('late list [name, pages, URL q]',
      [await firstName(), await page.locator('.pg-current:visible + span + span').innerText(), new URL(page.url()).searchParams.get('q')],
      ['ListA-all-held', '3', 'ListB'], ['ListB-all', '2', 'ListB'])

    const staleFail = hold('FailureA', { fail:true })
    await search('FailureA')
    await staleFail.seen()
    await settled('FailureB')
    await staleFail.send()
    check('late error', [await page.getByText('fixture error FailureA', {exact:true}).count(), await page.locator('tbody:visible').count()], [1,0], [0,1])

    const old = hold('LoadA'), current = hold('LoadB')
    await search('LoadA')
    await old.seen()
    await search('LoadB')
    await current.seen()
    await old.send()
    check('pending [tables, spinners]', [await page.locator('tbody:visible').count(), await busy()], [1,0], [0,1])
    await current.send()
    await waitRow('LoadB-all-held')
    assert.equal(await busy(), 0)

    const firstA = hold('SameA')
    await search('SameA')
    await firstA.seen()
    await settled('SameB')
    await settled('SameA')
    await firstA.send()
    check('A-B-A', await firstName(), 'SameA-all-held', 'SameA-all')

    const pageTwo = hold('Paged', { page:2 })
    await settled('Paged')
    await next()
    await pageTwo.seen()
    await settled('Reset')
    await pageTwo.send()
    check('page two after reset', [await firstName(), await page.locator('.pg-current:visible').innerText()],
      ['Paged-all-p2-held', '1'], ['Reset-all','1'])

    const hidden = hold('HideA', { role:'student' })
    await settled('HideA')
    await hidden.seen()
    await settled('HideB')
    await tab('学生')
    await waitRow('HideB-student')
    await hidden.send()
    check('student tab after hidden response', await firstName(), 'HideA-student-held', 'HideB-student')
    await tab('教师')
    await waitRow('HideB-teacher')
    await tab('用户')
    await waitRow('HideB-all')
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'users')

    const staleError = hold('StaleError', { fail:true })
    const live = hold('Live')
    await search('StaleError')
    await staleError.seen()
    await search('Live')
    await live.seen()
    await staleError.send()
    check('old error while loading [old error, spinners]',
      [await page.getByText('fixture error StaleError', {exact:true}).count(), await busy()], [1,0], [0,1])
    await live.send()
    check('old error after latest success', await page.locator('tbody:visible').count(), 0, 1)
    const failure = hold('CurrentFail', { fail:true })
    await search('CurrentFail')
    await failure.send()
    await page.getByText('fixture error CurrentFail', {exact:true}).waitFor()
    assert.equal(await busy(), 0)
    await settled('Recovered')
    console.log('PASS current error visible, next search recovers')

    // Only the list filter above the table; never click row controls.
    const filter = async i => {
      await page.locator('.ui-filter-bar button.ui-pill--select').click()
      await page.locator('.ui-popover-menu button').nth(i).click()
    }
    const staleStatus = hold('Filter')
    await search('Filter')
    await staleStatus.seen()
    await filter(2)
    await waitRow('Filter-all-disabled')
    await staleStatus.send()
    check('status filter [name, status URL]', [await firstName(),new URL(page.url()).searchParams.get('status')],
      ['Filter-all-held','disabled'], ['Filter-all-disabled','disabled'])
    await filter(0)
    await waitRow('Filter-all')

    await settled('PerTab')
    await next()
    await waitRow('PerTab-all-p2')
    assert.equal(await page.locator('tbody:visible tr').count(), 9)
    await tab('教师')
    await waitRow('PerTab-teacher')
    assert.equal(await page.locator('.pg-current:visible').innerText(), '1')
    await page.locator('div.mt-6:visible').filter({has:page.locator('.pg-current')}).locator('button.ui-pill--select').click()
    await page.locator('.ui-popover-menu button').first().click()
    await page.waitForFunction(() => [...document.querySelectorAll('tbody')].some(t => t.offsetWidth && t.querySelectorAll('tr').length === 10))
    await tab('用户')
    await waitRow('PerTab-all-p2')
    assert.equal(await page.locator('.pg-current:visible').innerText(), '2')
    await tab('教师')
    await waitRow('PerTab-teacher')
    assert.equal(await page.locator('tbody:visible tr').count(), 10)
    assert.equal(log.filter(l => l.q === 'PerTab' && l.role === 'teacher' && l.size === 10).length, 1)
    console.log('PASS independent tab pagination and size')

    const latestTeacher = hold('Changed', { role:'teacher', size:10 })
    await search('Changed')
    await latestTeacher.seen()
    await tab('用户')
    await waitRow('Changed-all')
    await tab('教师')
    assert.equal(await busy(), 1)
    await latestTeacher.send()
    await waitRow('Changed-teacher-held')
    assert.equal(await busy(), 0)
    assert.equal(log.filter(l => l.q === 'Changed').length, 3)
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'teachers')
    console.log('PASS pending tab switch and page reset')
    await search('None')
    await page.locator('tbody:visible tr td[colspan]').waitFor()
    assert.equal(await busy(), 0)
    await search('   Trim  ')
    await waitRow('Trim-teacher')
    assert.equal(new URL(page.url()).searchParams.get('q'), '   Trim  ')
    await page.locator('.ui-filter-bar .search-clear').click()
    await waitRow('Initial-teacher')
    assert.equal(new URL(page.url()).searchParams.has('q'), false)
    assert.deepEqual(await kpis(), ['118','72','45','7'])
    assert.equal(log.filter(l => l.size === 1).length, 4)
    console.log('PASS empty, trimmed request, cleared query, unchanged global KPIs')
    console.log('complete', mode, faults)
    assert.deepEqual(faults, [])
  } catch (e) {
    console.error('requests', log.slice(-10), 'UI', (await page.locator('body').innerText()).slice(0,420))
    throw e
  } finally {
    holds.forEach(h => h.release())
    await browser.close()
  }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
