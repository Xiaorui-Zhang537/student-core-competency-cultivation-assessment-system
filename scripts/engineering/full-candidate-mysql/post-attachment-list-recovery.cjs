// Compiled community/moderation entries. All responses are synthetic; no writes or live services.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg, mode] = process.argv.slice(2)
assert(['before', 'after'].includes(mode))
const dist = path.resolve(distArg), after = mode === 'after', origin = 'http://127.0.0.1:39896'
const areas = { TEACHER: '/teacher/community', STUDENT: '/student/community', ADMIN: '/admin/moderation/center' }
const post = id => ({ id, title: 'Practice ' + id, content: 'Synthetic post', authorId: 7, category: '学习讨论' })
const json = data => ({ json: { code: 200, data } })
const fail = { status: 503, json: { message: 'Synthetic attachment failure' } }
const files = [{ id: 19, originalName: 'Chart.png', mimeType: 'image/png' }]
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jaisAAAAASUVORK5CYII=', 'base64')
const wait = async (fn, label) => {
  const end = Date.now() + 10000
  while (!await fn()) { assert(Date.now() < end, label); await new Promise(r => setTimeout(r, 20)) }
}

async function run(browser, role, scenario) {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  page.setDefaultTimeout(10000)
  const zh = scenario === 'unknown'
  const main = page.locator('main'), back = main.getByRole('button', { name: zh ? '返回社区' : 'Back to Community', exact: true })
  const error = main.getByText(zh ? '暂时无法加载附件。' : 'Could not load attachments.', { exact: true })
  const retry = main.getByRole('button', { name: zh ? '重试' : 'Retry', exact: true })
  const section = main.getByRole('heading', { name: zh ? '资料' : 'Resources', exact: true })
  const runtimeFailures = [], held = [], lists = [], details = [], comments = [], replies = [], previews = [], errors = [], outside = []
  const enter = async id => {
    await main.getByRole('heading', { name: post(id).title, exact: true }).first().click()
    await back.waitFor()
    await main.getByText('Comment ' + id, { exact: true }).waitFor()
    await wait(() => lists.includes(id) && replies.includes(id), 'independent read ' + id)
  }
  const leave = async () => {
    await page.goBack({ waitUntil: 'commit' })
    await page.waitForURL(origin + areas[role]); await back.waitFor({ state: 'detached' })
    await main.getByRole('heading', { name: post(71).title, exact: true }).first().waitFor()
  }
  const settle = async (index, response) => {
    await wait(() => held[index], 'held list ' + index)
    const route = held[index], responsePromise = page.waitForResponse(r => r.request() === route.request())
    await route.fulfill(response); await (await responsePromise).finished()
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  }
  const imageState = () => page.evaluate(() => {
    const im = [...document.querySelectorAll('main img')].find(i => i.src.startsWith('blob:') && i.naturalWidth === 1)
    return { src: im?.src, ...window.fixtureUrls }
  })
  const showImage = async () => {
    await main.getByText('Chart.png', { exact: true }).waitFor()
    await wait(async () => (await imageState()).src, 'missing decoded chart')
    const state = await imageState(); assert.deepEqual(state.created, [state.src]); assert.deepEqual(state.revoked, [])
    return state.src
  }
  try {
    await page.addInitScript(locale => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('locale', locale)
      window.EventSource = class { addEventListener() {} close() {} }
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
      window.fixtureUrls = { created: [], revoked: [] }
      URL.createObjectURL = b => { const u = create(b); if (b.type === 'image/png') window.fixtureUrls.created.push(u); return u }
      URL.revokeObjectURL = u => { if (window.fixtureUrls.created.includes(u)) window.fixtureUrls.revoked.push(u); return revoke(u) }
    }, zh ? 'zh-CN' : 'en-US')
    page.on('pageerror', e => errors.push(e.message))
    // Vue production may report a rejected lifecycle hook to console rather than to pageerror.
    page.on('console', async msg => {
      if (msg.type() !== 'error') return
      for (const a of msg.args()) {
        const v = await a.jsonValue().catch(() => null)
        if (v?.code === 503 && v.message === fail.json.message) runtimeFailures.push(v.code)
      }
    })
    await page.routeWebSocket('**/*', s => s.close())
    await page.route('**/*', async r => {
      const u = new URL(r.request().url()), k = u.pathname, m = r.request().method()
      if (u.protocol === 'blob:' && m === 'GET') return r.continue()
      if (u.origin !== origin || m !== 'GET') { outside.push([m, k]); return r.abort() }
      if (!k.startsWith('/api/')) {
        const f = path.resolve(dist, path.extname(k) ? '.' + k : 'index.html')
        assert(f.startsWith(dist + path.sep)); return r.fulfill({ path: f })
      }
      if (k === '/api/users/profile') return r.fulfill(json({ id: 7, role, username: 'Fixture' }))
      if (k === '/api/community/posts') return r.fulfill(json({ items: [post(71), post(72)], total: 2 }))
      const detail = k.match(/^\/api\/community\/posts\/(71|72)(\/comments)?$/)
      if (detail) {
        const id = Number(detail[1])
        if (!detail[2]) { details.push(id); return r.fulfill(json(post(id))) }
        if (u.searchParams.has('parentId')) {
          assert.deepEqual(Object.fromEntries(u.searchParams), { page: '1', size: '10', parentId: '8' })
          replies.push(id); return r.fulfill(json({ items: [], total: 0 }))
        }
        assert.deepEqual(Object.fromEntries(u.searchParams), { page: '1', size: '20', orderBy: 'time' })
        comments.push(id); return r.fulfill(json({ items: [{ id: 8, content: 'Comment ' + id }], total: 1 }))
      }
      if (k === '/api/files/related') {
        const id = Number(u.searchParams.get('relatedId')); assert([71, 72].includes(id))
        assert.deepEqual(Object.fromEntries(u.searchParams), { purpose: 'community_post', relatedId: String(id) })
        lists.push(id); held.push(r); return
      }
      if (k === '/api/files/19/preview') {
        previews.push(19); return r.fulfill({ contentType: 'image/png', body: png })
      }
      return r.fulfill(json(k.endsWith('/stats') ? {} : /unread.*count/.test(k) ? 0 : []))
    })
    await page.goto(origin + areas[role], { waitUntil: 'domcontentloaded' }); await enter(71)
    if (scenario.startsWith('late')) {
      // A late failure must not revoke the replacement visit's confirmed preview, even for the same post.
      await leave(); await enter(scenario === 'late' ? 72 : 71); await settle(1, json(files))
      const src = await showImage(); await settle(0, fail)
      assert.equal(await showImage(), src); assert.equal(await retry.count(), 0); assert.equal(await error.count(), 0)
    } else if (scenario === 'normal' || scenario === 'empty') {
      await settle(0, json(scenario === 'empty' ? [] : files))
      if (scenario === 'normal') await showImage(); else assert.equal(await section.count(), 0)
      assert.equal(await retry.count(), 0); assert.equal(await error.count(), 0)
    } else {
      await settle(0, scenario === 'unknown' ? json(null) : fail)
      if (after) {
        await error.waitFor(); await section.waitFor()
        // Two immediate user intentions must not enqueue two identical in-flight list requests.
        await retry.evaluate(b => { b.click(); b.click() })
        await wait(() => held.length === 2, 'missing scoped retry'); assert(await retry.isDisabled())
        await main.getByText('Comment 71', { exact: true }).waitFor()
        if (scenario === 'repeat') {
          await settle(1, fail); await wait(() => retry.isEnabled(), 'retry stayed disabled')
          await retry.click(); await settle(2, json(files)); await showImage()
        } else if (scenario === 'recover-empty') {
          await settle(1, json([])); await section.waitFor({ state: 'detached' })
        } else { await settle(1, scenario === 'unknown' ? { json: { data: files } } : json(files)); await showImage() }
        assert.equal(await retry.count(), 0); assert.equal(await error.count(), 0)
      } else { assert.equal(await section.count(), 0); assert.equal(await retry.count(), 0) }
    }
    const late = scenario.startsWith('late'), control = ['normal', 'empty'].includes(scenario)
    if (!after && !control && scenario !== 'unknown') {
      await wait(() => errors.length || runtimeFailures.length, 'baseline failure did not reach Vue error handler')
      assert.equal(errors.length + runtimeFailures.length, 1)
    } else { assert.deepEqual(errors, []); assert.deepEqual(runtimeFailures, []) }
    const expected = late ? [71, scenario === 'late' ? 72 : 71] : [71]
    assert.deepEqual(details, expected); assert.deepEqual(comments, expected); assert.deepEqual(replies, expected)
    assert.deepEqual(lists, late || control || !after ? expected : Array(scenario === 'repeat' ? 3 : 2).fill(71))
    assert.deepEqual(previews, late || scenario === 'normal' || (after && ['recover-file', 'repeat', 'unknown'].includes(scenario)) ? [19] : [])
    assert.deepEqual(outside, [])
    await leave()
    const final = await imageState(); assert.deepEqual(final.revoked, final.created)
    console.log('PASS', mode, role, scenario, 'list IDs', lists.join(','), 'runtime errors', errors.length + runtimeFailures.length)
  } finally { await page.close() }
}
;(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true })
  try {
    const cases = Object.keys(areas).flatMap(role => ['recover-file', 'recover-empty', 'empty'].map(s => [role, s]))
    for (const s of ['repeat', 'late', 'late-same', 'normal', 'unknown']) cases.push(['TEACHER', s])
    const selected = cases.filter(([, s]) => !process.argv[4] || s === process.argv[4])
    assert(selected.length > 0, 'Unknown scenario')
    for (const [role, s] of selected) await run(b, role, s)
  } finally { await b.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
