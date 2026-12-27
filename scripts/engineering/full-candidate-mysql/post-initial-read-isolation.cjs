// Compiled community entry points. All APIs, including attachment bytes, are local synthetic fixtures.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg, mode] = process.argv.slice(2)
assert(['before', 'after'].includes(mode))
const dist = path.resolve(distArg), after = mode === 'after', origin = 'http://127.0.0.1:39895'
const areas = { TEACHER: '/teacher/community', STUDENT: '/student/community', ADMIN: '/admin/moderation/center' }
const post = { id: 71, title: 'Practice discussion', content: 'Sample body', category: '学习讨论', authorId: 19 }
const filename = 'One pixel.png', file = { id: 10, originalName: filename, mimeType: 'image/png' }
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jaisAAAAASUVORK5CYII=', 'base64')
const comment = { id: 8, content: 'Synthetic initial comment', createdAt: '2026-01-01T00:00:00Z' }
const json = data => ({ json: { code: 200, data } })
const results = { comments: json({ items: [comment], total: 1 }), list: json([file]), preview: { contentType: 'image/png', body: image } }

async function run(browser, role, scenario) {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  const main = page.locator('main'), row = main.getByText(comment.content, { exact: true })
  const name = main.getByText(filename, { exact: true }), download = main.getByRole('button', { name: 'Download', exact: true })
  const calls = { comments: 0, list: 0, preview: 0, detail: 0, replies: 0, download: 0 }, blocked = new Map(), errors = [], unexpected = []
  const wait = async (fn, message) => {
    const end = Date.now() + 12000
    while (!await fn()) { assert(Date.now() < end, message); await new Promise(r => setTimeout(r, 20)) }
  }
  const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  // A detached comment read must not finish another route's in-flight mutation.
  const overlappingLike = scenario === 'leave-comments-during-like'
  let interceptedLikes = 0
  const held = {
    'slow-comments': ['comments'], inverse: ['list'], retry: ['comments'],
    'leave-comments': ['comments'], 'leave-comments-during-like': ['comments'], 'leave-list': ['list'], 'leave-preview': ['preview'], 'leave-both': ['comments', 'list'],
  }[scenario]
  const reply = async (kind, response = results[kind]) => {
    await wait(() => blocked.has(kind), 'Request not held: ' + kind)
    const route = blocked.get(kind); blocked.delete(kind)
    const received = page.waitForResponse(res => res.request() === route.request())
    await route.fulfill(response); await (await received).finished(); await frames()
  }
  const scoped = async (kind, route) => {
    if (++calls[kind] === 1 && held.includes(kind)) { blocked.set(kind, route); return }
    return route.fulfill(results[kind])
  }
  const showFile = async () => {
    await name.waitFor(); await download.waitFor(); assert(await download.isEnabled())
    await wait(() => page.evaluate(() => [...document.querySelectorAll('main img')].some(im =>
      im.src.startsWith('blob:') && im.naturalWidth === 1 && im.parentElement.innerText.includes('One pixel.png'))), 'Image not decoded')
  }
  const tryDownload = async () => {
    const [d] = await Promise.all([page.waitForEvent('download'), download.click()])
    assert.equal(d.suggestedFilename(), filename)
    const chunks = []
    for await (const chunk of await d.createReadStream()) chunks.push(chunk)
    assert.deepEqual(Buffer.concat(chunks), image)
  }
  const showRow = async () => { await row.waitFor(); await main.getByRole('heading', { name: /^1 Comments?$/ }).waitFor(); await wait(() => calls.replies === 1, 'Missing row replies read') }
  const lifetimes = () => page.evaluate(() => window.fixtureUrls)
  const leave = async () => {
    await page.goBack({ waitUntil: 'commit' }); await page.waitForURL(origin + areas[role])
    // The same heading also exists on the leaving detail during its route transition.
    await main.getByRole('button', { name: 'Back to Community', exact: true }).waitFor({ state: 'detached' })
    await main.getByRole('heading', { name: post.title, exact: true }).first().waitFor()
  }
  try {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('locale', 'en-US')
      window.EventSource = class { addEventListener() {} close() {} }
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
      window.fixtureUrls = { created: [], revoked: [] }
      URL.createObjectURL = blob => { const u = create(blob); if (blob.type === 'image/png') window.fixtureUrls.created.push(u); return u }
      URL.revokeObjectURL = u => { if (window.fixtureUrls.created.includes(u)) window.fixtureUrls.revoked.push(u); return revoke(u) }
    })
    page.on('pageerror', e => errors.push(e.message))
    await page.routeWebSocket('**/*', r => r.close())
    await page.route('**/*', async r => {
      const u = new URL(r.request().url()), k = u.pathname, m = r.request().method()
      if (u.protocol === 'blob:' && m === 'GET') return r.continue()
      if (overlappingLike && u.origin === origin && m === 'POST' && k === '/api/community/posts/71/like') {
        assert.equal(++interceptedLikes, 1); blocked.set('like', r); return
      }
      if (u.origin !== origin || m !== 'GET') { unexpected.push([m, k]); return r.abort() }
      if (!k.startsWith('/api/')) {
        const f = path.resolve(dist, path.extname(k) ? '.' + k : 'index.html')
        assert(f.startsWith(dist + path.sep)); return r.fulfill({ path: f })
      }
      if (k === '/api/users/profile') return r.fulfill(json({ id: 7, role, username: 'Fixture' }))
      if (k === '/api/community/posts') return r.fulfill(json({ items: [post], total: 1 }))
      if (k === '/api/community/posts/71') { ++calls.detail; return r.fulfill(json(post)) }
      if (k === '/api/community/posts/71/comments') {
        if (u.searchParams.has('parentId')) {
          assert.deepEqual(Object.fromEntries(u.searchParams), { page: '1', size: '10', parentId: '8' })
          ++calls.replies; return r.fulfill(json({ items: [], total: 0 }))
        }
        assert.deepEqual(Object.fromEntries(u.searchParams), { page: '1', size: '20', orderBy: 'time' })
        return scoped('comments', r)
      }
      if (k === '/api/files/related') {
        assert.deepEqual(Object.fromEntries(u.searchParams), { purpose: 'community_post', relatedId: '71' })
        return scoped('list', r)
      }
      if (k === '/api/files/10/preview') return scoped('preview', r)
      if (k === '/api/files/10/download') {
        ++calls.download; assert.equal(r.request().headers().authorization, 'Bearer fixture')
        return r.fulfill({ contentType: 'application/octet-stream', body: image })
      }
      return r.fulfill(json(k.endsWith('/stats') ? {} : /unread.*count/.test(k) ? 0 : []))
    })
    await page.goto(origin + areas[role], { waitUntil: 'domcontentloaded' })
    await main.getByRole('heading', { name: post.title, exact: true }).first().click()
    await main.getByRole('button', { name: 'Back to Community', exact: true }).waitFor()
    const kind = held[0]
    await wait(() => blocked.has(kind), 'Missing initial ' + kind)
    if (scenario === 'leave-both') {
      if (after) await wait(() => blocked.has('list'), 'Missing concurrent list read')
      else { await frames(); assert.equal(calls.list, 0) }
      assert.equal(await row.count(), 0); assert.equal(await name.count(), 0)
    } else if (kind === 'comments') {
      if (after) { await showFile(); if (scenario === 'slow-comments') await tryDownload() }
      else { await frames(); assert.equal(calls.list, 0); assert.equal(await name.count(), 0); assert.equal(await download.count(), 0) }
      assert.equal(await row.count(), 0)
    } else {
      await showRow()
      if (kind === 'list') assert.equal(await name.count(), 0)
    }
    if (scenario.startsWith('leave-')) {
      const before = await lifetimes()
      if (overlappingLike) {
        await main.locator('textarea').first().fill('Synthetic unsent draft')
        assert(await main.getByRole('button', { name: 'Post Comment', exact: true }).first().isDisabled())
      }
      await leave()
      if (scenario === 'leave-both' && after) await reply('list')
      if (overlappingLike) {
        await main.getByRole('button', { name: '0', exact: true }).first().press('Space')
        const busy = main.getByText('Loading...', { exact: true })
        await busy.waitFor()
        await wait(() => blocked.has('like'), 'Missing synthetic like')
        const message = 'Obsolete detail comment failure'
        await reply(kind, { status: 503, json: { message } })
        assert(await busy.isVisible())
        assert.equal(await page.getByText(message, { exact: true }).count(), 0)
        await reply('like', json({ liked: true }))
        await main.getByRole('button', { name: '1', exact: true }).waitFor()
        assert.equal(interceptedLikes, 1)
      } else await reply(kind)
      const final = await lifetimes()
      assert.deepEqual(final.created, before.created); assert.deepEqual(final.revoked, before.created)
      assert.equal(await name.count(), 0); assert.equal(await row.count(), 0)
    } else {
      if (scenario === 'retry') {
        await reply(kind, { status: 503, json: { message: 'Synthetic read failure' } })
        await main.getByText('Could not load comments.', { exact: true }).waitFor()
        await showFile(); await main.getByRole('button', { name: 'Retry', exact: true }).click()
      } else await reply(kind)
      await showFile(); await showRow()
      if (!after && scenario === 'slow-comments') await tryDownload()
      await leave()
      const { created, revoked } = await lifetimes(); assert.equal(created.length, 1); assert.deepEqual(revoked, created)
    }
    const leftBeforeComments = ['leave-comments', 'leave-both', 'leave-comments-during-like'].includes(scenario)
    const list = +(!leftBeforeComments || after), preview = +(list && !['leave-list', 'leave-both'].includes(scenario))
    assert.deepEqual(calls, { detail: 1, comments: scenario === 'retry' ? 2 : 1, list, preview, replies: +!leftBeforeComments, download: +(scenario === 'slow-comments') })
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, []); assert.equal(blocked.size, 0)
    console.log('PASS', role, scenario, mode, JSON.stringify(calls))
  } catch (e) { console.error(role, scenario, calls, errors, unexpected, (await main.innerText().catch(() => '')).slice(-1200)); throw e }
  finally { await page.close() }
}
;(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true })
  try {
    for (const role of Object.keys(areas)) await run(b, role, 'slow-comments')
    for (const s of ['inverse', 'retry', 'leave-comments', 'leave-list', 'leave-preview', 'leave-both']) await run(b, 'TEACHER', s)
    if (after) for (const role of ['STUDENT', 'ADMIN']) await run(b, role, 'leave-comments-during-like')
  } finally { await b.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
