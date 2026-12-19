// Local fixture only: node admin-search-order-diagnostic.cjs <dist> before|after
// Playwright 1.65.2, @sparticuz/chromium 158.0.1. No running API or web server required.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const dist = path.resolve(process.argv[2])
const mode = process.argv[3]
assert(['before', 'after'].includes(mode))
const before = mode === 'before'
const host = 'http://127.0.0.1:39839'
const endpoint = '/api/admin/courses'
const statuses = ['', 'draft', 'published', 'archived']
const totals = n => [n, 3, n - 7, 4]
// Held replies use a distinct total so a late overwrite is observable even on repeated keys.
const statsFor = (q, diff, old) => totals(old ? 42 : diff ? 37 : q.endsWith('A') ? 31 : 29)
const details = url => {
  const p = new URL(url).searchParams
  return { q: p.get('query') || '', size: Number(p.get('size')), page: Number(p.get('page')),
    status: p.get('status') || '', diff: p.get('difficulty') || '' }
}
const gate = () => {
  let release
  return { wait: new Promise(r => { release = r }), release }
}
async function main() {
  const binary = (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch({ executablePath: await binary.executablePath(), args: binary.args, headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  page.setDefaultTimeout(8000)
  const holds = [], log = [], faults = []
  page.on('pageerror', e => faults.push(String(e)))
  const hold = (q, size = 20, fail = false, status = '') => {
    const g = gate()
    const entry = { q, size, status, fail, g }
    holds.push(entry)
    return {
      async seen() {
        for (let i = 0; i < 200; i++) {
          if (entry.request) return
          await new Promise(r => setTimeout(r, 25))
        }
        throw Error('missing request: ' + JSON.stringify({ q, size, status }))
      },
      async send() {
        await this.seen()
        const done = page.waitForResponse(r => r.request() === entry.request)
        g.release()
        await (await done).finished()
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
      }
    }
  }
  const input = page.getByPlaceholder('搜索', { exact: true })
  const search = q => input.fill(q)
  const row = page.locator('tbody tr').first().locator('td').nth(1).locator('div').first()
  const kpi = '.glass-interactive .text-3xl'
  const waitRow = title => page.getByRole('row').filter({ has: page.getByText(title, { exact: true }) }).waitFor()
  const waitStats = n => page.waitForFunction(({ kpi, n }) => document.querySelector(kpi)?.textContent.trim() === n, { kpi, n: String(n) })
  const stats = async () => (await page.locator(kpi).allTextContents()).map(s => s.trim())
  const settled = async q => {
    await search(q)
    await waitRow(q)
    await waitStats(statsFor(q)[0])
  }
  const count = (q, size, diff = '') => log.filter(l => l.q === q && l.size === size && l.diff === diff).length
  const check = (label, actual, prev, next) => {
    assert.deepEqual(actual, before ? prev : next, label)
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
      const { origin, pathname } = new URL(request.url())
      if (origin !== host) return route.abort()
      if (!pathname.startsWith('/api/')) {
        const file = path.resolve(dist, path.extname(pathname) ? '.' + pathname : 'index.html')
        return file.startsWith(dist + path.sep) ? route.fulfill({ path: file }).catch(() => route.abort()) : route.abort()
      }
      const ok = data => route.fulfill({ json: { code: 200, data } })
      if (pathname === '/api/users/profile') return ok({id: 101, role: 'ADMIN', username: 'FixtureAdmin'})
      if (pathname !== endpoint) return ok({ items: [], total: 0, page: 1, size: 20, totalPages: 1 })
      const args = details(request.url())
      const { q, size, status, page: p, diff } = args
      log.push(args)
      const h = holds.find(h => !h.request && h.q === q && h.size === size && h.status === status)
      if (h) {
        h.request = request
        await h.g.wait
        if (h.fail) return route.fulfill({ status: 503, json: { code: 503, message: 'fixture error ' + q } })
      }
      const total = statsFor(q, diff, !!h)[statuses.indexOf(status)]
      const start = (p - 1) * size
      const items = Array.from({ length: Math.max(0, Math.min(total - start, size)) }, (_, i) => ({
        id: start + i + 1, title: (q || 'Initial') + (h ? '-held' : '') + (diff ? '-' + diff : '') +
          (status ? '-' + status : '') + (p > 1 ? '-' + p : '') + (i ? '#' + i : ''),
        status: status || 'published', difficulty: diff || 'beginner', teacherName: 'Fixture teacher', studentCount: 11
      }))
      return ok({ items, total, page: p, size, totalPages: Math.ceil(total / size) })
    })

    const initial = hold('')
    await page.goto(host + '/admin/courses', {waitUntil: 'domcontentloaded'})
    await initial.seen()
    const first = hold('Strict')
    await search('Strict')
    await initial.send()
    await first.seen()
    check('KPI before current list returns', count('Strict', 1), 4, 0)
    await first.send()
    await waitRow('Strict-held')
    await waitStats(29)

    const staleList = hold('ListA')
    await search('ListA')
    await staleList.seen()
    await settled('ListB')
    await staleList.send()
    check('late listing', [await row.innerText(), await page.locator('tbody tr').count(), await page.locator('.pg-current + span + span').innerText()],
      ['ListA-held', 20, '3'], ['ListB', 20, '2'])

    const staleFail = hold('FailureA', 20, true)
    await search('FailureA')
    await staleFail.seen()
    await settled('FailureB')
    await staleFail.send()
    check('late list error', await page.getByText('fixture error FailureA', {exact: true}).count(), 1, 0)

    const old = hold('LoadA'), current = hold('LoadB')
    await search('LoadA')
    await old.seen()
    await search('LoadB')
    await current.seen()
    await old.send()
    if (before) await waitStats(29)
    check('pending list [tables, spinners, early counts]',
      [await page.locator('tbody').count(), await page.locator('[role=status] .loading-spinner').count(), count('LoadB', 1)],
      [1, 0, 4], [0, 1, 0])
    await current.send()
    await waitRow('LoadB-held')
    await waitStats(29)

    for (const fail of [false, true]) {
      const a = fail ? 'KFailA' : 'KpiA', b = fail ? 'KFailB' : 'KpiB'
      const oldKpi = hold(a, 1, fail)
      await search(a)
      await oldKpi.seen()
      await settled(b)
      await oldKpi.send()
      check('late KPI ' + (fail ? 'error' : 'success'), await stats(), fail ? ['-'] : ['42','3','24','4'], ['29','3','22','4'])
      assert.equal(await row.innerText(), b)
    }

    const prevK = hold('BusyA', 1), nowK = hold('BusyB', 1)
    await search('BusyA')
    await prevK.seen()
    await search('BusyB')
    await nowK.seen()
    await prevK.send()
    check('pending counts', [await page.locator(kpi).count(), await page.locator('[role=status] .loading-spinner').count()], [4, 0], [0, 1])
    await nowK.send()
    await waitStats(42)

    const firstA = hold('ReuseA')
    await search('ReuseA')
    await firstA.seen()
    await settled('ReuseB')
    await settled('ReuseA')
    await firstA.send()
    check('list A-B-A', await row.innerText(), 'ReuseA-held', 'ReuseA')
    assert.equal(count('ReuseA', 20), 2)
    assert.equal(count('ReuseA', 1), 4)
    const firstCount = hold('LoopA', 1)
    await search('LoopA')
    await firstCount.seen()
    await settled('LoopB')
    await settled('LoopA')
    await firstCount.send()
    check('counts A-B-A', await stats(), ['42','3','24','4'], ['31','3','24','4'])
    const nextPage = () => page.locator('.pg-btn').nth(2).click()
    await nextPage()
    await waitRow('LoopA-2')
    await waitStats(before ? 42 : 31)
    check('cached A after pagination', await stats(), ['42','3','24','4'], ['31','3','24','4'])
    assert.equal(count('LoopA', 1), 5)

    const oldDuringFail = hold('ErrorA', 1)
    await search('ErrorA')
    await oldDuringFail.seen()
    const failed = hold('ErrorB', 20, true)
    await search('ErrorB')
    await failed.send()
    await page.getByText('fixture error ErrorB', { exact: true }).waitFor()
    check('current list error while previous count held', await page.locator('[role=status] .loading-spinner').count(), 1, 0)
    await oldDuringFail.send()
    check('old count after current list error', await stats(), ['42','3','24','4'], [])
    assert.equal(count('ErrorB', 1), 0)
    await settled('Recovered')
    assert.equal(await page.getByText('fixture error ErrorB', {exact:true}).count(), 0)

    const badCount = hold('BadCount', 1, true)
    await search('BadCount')
    await badCount.send()
    await waitStats('-')
    assert.equal(await row.innerText(), 'BadCount')
    assert.equal(await page.locator('[role=status] .loading-spinner').count(), 0)
    console.log('PASS current count error preserves course listing')

    await settled('Filtered')
    await nextPage()
    await waitRow('Filtered-2')
    const choose = async (filter, option) => {
      await page.locator('button.ui-pill--select').nth(filter).click()
      await page.locator('.ui-popover-menu button').nth(option).click()
    }
    await choose(0, 1)
    await waitRow('Filtered-draft')
    await waitStats(29)
    assert.equal(await page.locator('.pg-current').innerText(), '1')
    assert.equal(count('Filtered', 1), 4)
    assert.equal(await page.locator('tbody tr').count(), 3)
    await choose(1, 2)
    await waitRow('Filtered-intermediate-draft')
    await waitStats(37)
    assert.deepEqual(await stats(), ['37','3','30','4'])
    assert.deepEqual(log.filter(l => l.q === 'Filtered' && l.diff && l.size === 1).map(l => l.status).sort(), [...statuses].sort())
    await choose(0, 0)
    await waitRow('Filtered-intermediate')
    await choose(2, 0)
    await page.locator('tbody tr').nth(9).waitFor()
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 10)
    assert.equal(count('Filtered', 10, 'intermediate'), 1)
    assert.equal(count('Filtered', 1, 'intermediate'), 4)
    console.log('PASS pagination, reset, draft-only list, status-independent counts, new difficulty key, page size and TTL reuse')
    // Check a microtask after the native input handler, before the 250 ms timer can run.
    const pendingUi = await input.evaluate(async (el, kpi) => {
      el.value = 'QuickEdit'
      el.dispatchEvent(new Event('input', { bubbles: true }))
      await Promise.resolve()
      return ['tbody', kpi, '.pg-current', '[role=status] .loading-spinner'].map(selector => document.querySelectorAll(selector).length)
    }, kpi)
    check('debounce [table, counts, pagination, spinner]', pendingUi, [1,4,1,0], [0,0,0,1])
    await search('FinalEdit')
    await waitRow('FinalEdit-intermediate')
    await waitStats(37)
    assert.equal(count('FinalEdit', 10, 'intermediate'), 1)
    assert.equal(count('FinalEdit', 1, 'intermediate'), 4)
    assert.equal(count('QuickEdit', 10, 'intermediate'), 0)

    const leaving = hold('Leaving', 10)
    await search('Leaving')
    await leaving.seen()
    await page.locator('button.dock-item').nth(1).click()
    await page.waitForURL(host + '/admin/people**')
    await page.waitForFunction(() => !Array.from(document.querySelectorAll('main input')).some(el => el.value === 'Leaving'))
    await leaving.send()
    check('counts launched from list after unmount', count('Leaving', 1, 'intermediate'), 4, 0)
    console.log('complete', mode, faults)
    assert.deepEqual(faults, [])
  } catch (e) {
    console.error('requests', log.slice(-9), 'UI', (await page.locator('body').innerText()).slice(0,400))
    throw e
  } finally {
    holds.forEach(h => h.g.release())
    await browser.close()
  }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
