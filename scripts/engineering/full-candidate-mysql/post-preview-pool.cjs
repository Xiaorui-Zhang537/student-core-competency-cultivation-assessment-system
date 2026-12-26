// Compiled community detail; controlled local image responses measure initial reads (not decode retries).
const assert = require('node:assert/strict'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg, mode] = process.argv.slice(2)
assert(['before', 'after'].includes(mode))
const dist = path.resolve(distArg), after = mode === 'after', origin = 'http://127.0.0.1:39896'
const areas = { TEACHER: '/teacher/community', STUDENT: '/student/community', ADMIN: '/admin/moderation/center' }
const post = { id: 71, title: 'Practice discussion', content: 'Fixture', category: '学习讨论', authorId: 19 }
const images = Array.from({ length: 8 }, (_, i) => ({ id: 10 + i, originalName: 'Image ' + i + '.png', mimeType: 'image/png' }))
const pdf = { id: 31, originalName: 'File.pdf', mimeType: 'application/pdf' }
const files = [images[0], pdf, ...images.slice(1)], ids = images.map(f => f.id)
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jaisAAAAASUVORK5CYII=', 'base64')
const json = data => ({ json: { code: 200, data } })
const until = async (fn, msg) => {
  const end = Date.now() + 12000
  while (!await fn()) { assert(Date.now() < end, msg); await new Promise(r => setTimeout(r, 20)) }
}
async function run(browser, role, scenario) {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  const main = page.locator('main'), back = main.getByRole('button', { name: 'Back to Community', exact: true })
  const held = new Map(), reads = [], errors = [], unexpected = []
  let peak = 0, lists = 0, downloads = 0, replacementReads = 0
  const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const decoded = () => main.locator('img').evaluateAll(imgs => imgs.filter(i => i.src.startsWith('blob:') && i.naturalWidth === 1).map(i => i.parentElement.querySelector('[title]').title))
  const release = async (id, fail = false) => {
    await until(() => held.has(id), 'Missing held preview: ' + id)
    const r = held.get(id); held.delete(id)
    const received = page.waitForResponse(res => res.request() === r.request())
    await r.fulfill(fail ? { status: 503, json: { message: 'Synthetic failure' } } : { contentType: 'image/png', body: image })
    await (await received).finished(); await frames()
  }
  const leave = async () => {
    await page.goBack({ waitUntil: 'commit' }); await page.waitForURL(origin + areas[role])
    await back.waitFor({ state: 'detached' })
    await main.getByRole('heading', { name: post.title, exact: true }).first().waitFor()
  }
  try {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('locale', 'en-US')
      window.EventSource = class { addEventListener() {} close() {} }
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
      window.fixtureURLs = { created: [], revoked: [] }
      URL.createObjectURL = b => { const u = create(b); if (b.type === 'image/png') window.fixtureURLs.created.push(u); return u }
      URL.revokeObjectURL = u => { if (window.fixtureURLs.created.includes(u)) window.fixtureURLs.revoked.push(u); return revoke(u) }
    })
    page.on('pageerror', e => errors.push(e.message)); await page.routeWebSocket('**/*', r => r.close())
    await page.route('**/*', async r => {
      const u = new URL(r.request().url()), k = u.pathname
      if (u.protocol === 'blob:' && r.request().method() === 'GET') return r.continue()
      if (u.origin !== origin || r.request().method() !== 'GET') { unexpected.push(k); return r.abort() }
      if (!k.startsWith('/api/')) {
        const f = path.resolve(dist, path.extname(k) ? '.' + k : 'index.html')
        assert(f.startsWith(dist + path.sep)); return r.fulfill({ path: f })
      }
      if (k === '/api/users/profile') return r.fulfill(json({ id: 7, role, username: 'Fixture' }))
      if (k === '/api/community/posts') return r.fulfill(json({ items: [post], total: 1 }))
      if (k === '/api/community/posts/71') return r.fulfill(json(post))
      if (k === '/api/community/posts/71/comments') return r.fulfill(json({ items: [], total: 0 }))
      if (k === '/api/files/related') {
        assert.deepEqual(Object.fromEntries(u.searchParams), { purpose: 'community_post', relatedId: '71' })
        lists++; return r.fulfill(json(scenario === 'revisit' && lists === 2
          ? [{ id: 41, originalName: 'Replacement.png', mimeType: 'image/png' }] : files))
      }
      const m = k.match(/^\/api\/files\/(\d+)\/preview$/)
      if (m) {
        const id = Number(m[1]); assert.equal(r.request().headers().authorization, 'Bearer fixture')
        if (scenario === 'revisit' && id === 41 && lists === 2) {
          replacementReads++; return r.fulfill({ contentType: 'image/png', body: image })
        }
        assert(ids.includes(id) && !reads.includes(id)); reads.push(id); held.set(id, r)
        peak = Math.max(peak, held.size); return
      }
      if (k === '/api/files/31/download') {
        downloads++; assert.equal(r.request().headers().authorization, 'Bearer fixture')
        return r.fulfill({ contentType: 'application/octet-stream', body: 'file bytes' })
      }
      return r.fulfill(json(k.endsWith('/stats') ? {} : /unread.*count/.test(k) ? 0 : []))
    })
    await page.goto(origin + areas[role], { waitUntil: 'domcontentloaded' })
    await main.getByRole('heading', { name: post.title, exact: true }).first().click(); await back.waitFor()
    const n = after ? 3 : 1; await until(() => held.size >= n, 'Missing initial wave'); await frames()
    assert.deepEqual([...held.keys()].sort(), ids.slice(0, n))
    const names = main.locator('[title]').filter({ hasText: /^(Image [0-7]\.png|File\.pdf)$/ })
    assert.deepEqual(await names.allTextContents().then(v => v.map(s => s.trim())), files.map(f => f.originalName))
    if (['leave', 'revisit'].includes(scenario)) {
      await leave()
      let replacementURL
      if (scenario === 'revisit') {
        await main.getByRole('heading', { name: post.title, exact: true }).first().click(); await back.waitFor()
        await until(async () => (await decoded()).includes('Replacement.png'), 'Replacement not decoded')
        replacementURL = await main.locator('img[src^="blob:"]').getAttribute('src')
      }
      for (const id of ids.slice(0, n)) await release(id)
      assert.deepEqual([...reads].sort(), ids.slice(0, n))
      if (scenario === 'revisit') {
        assert.deepEqual(await decoded(), ['Replacement.png'])
        assert.equal(await main.locator('img[src^="blob:"]').getAttribute('src'), replacementURL)
        assert.deepEqual(await page.evaluate(() => window.fixtureURLs), { created: [replacementURL], revoked: [] })
        await leave()
      }
    } else {
      const dl = page.waitForEvent('download')
      await main.getByRole('button', { name: 'Download', exact: true }).nth(1).click()
      const file = await dl; assert.equal(file.suggestedFilename(), pdf.originalName)
      const chunks = []; for await (const c of await file.createReadStream()) chunks.push(c)
      assert.equal(Buffer.concat(chunks).toString(), 'file bytes')
      if (after) {
        await release(11); await release(12); await until(async () => (await decoded()).length === 2, 'No early decodes')
        assert.deepEqual(await decoded(), images.slice(1,3).map(f => f.originalName))
        await until(() => held.has(13) && held.has(14), 'No work-conserving refill')
      } else assert.deepEqual(await decoded(), [])
      for (const id of ids) if (!after || (id !== 11 && id !== 12)) await release(id, scenario === 'failure' && id === 14)
      const expected = images.filter(f => !(scenario === 'failure' && f.id === 14)).map(f => f.originalName)
      await until(async () => (await decoded()).length === expected.length, 'Incomplete final decode'); assert.deepEqual(await decoded(), expected)
      assert.deepEqual([...reads].sort(), ids); await leave()
    }
    const { created, revoked } = await page.evaluate(() => window.fixtureURLs)
    assert.equal(created.length, scenario === 'leave' ? 0 : scenario === 'revisit' ? 1 : scenario === 'failure' ? 7 : 8)
    assert.deepEqual([...revoked].sort(), [...created].sort()); assert.equal(peak, n)
    assert.equal(replacementReads, +(scenario === 'revisit')); assert.equal(lists, 1 + replacementReads)
    assert.equal(downloads, +!['leave', 'revisit'].includes(scenario)); assert.equal(held.size, 0)
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, [])
    console.log('PASS preview pool', mode, role, scenario, JSON.stringify({ reads, peak, lists, downloads, replacementReads, created: created.length, revoked: revoked.length }))
  } finally { await page.close() }
}
;(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true })
  try { for (const role of Object.keys(areas)) await run(b, role, 'normal')
    for (const scenario of ['leave', 'failure', 'revisit']) await run(b, 'TEACHER', scenario)
  } finally { await b.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
