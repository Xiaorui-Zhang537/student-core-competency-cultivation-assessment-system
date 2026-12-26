// Exercise the built personnel-management route using synthetic loopback reads only.
'use strict'
const assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after'
assert(['before', 'after'].includes(mode))
const origin = 'http://127.0.0.1:31513', users = '/api/admin/users'
function deferred() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}
async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE, headless:true, args:['--no-sandbox','--disable-dev-shm-usage']})
  try {
    const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
    page.setDefaultTimeout(8500)
    const reads = [], writes = [], errors = [], plans = []
    let count = 0
    function nextDisabled() {
      const seen = deferred(), outcome = deferred(), done = deferred()
      plans.push({seen,outcome,done})
      return {seen:seen.promise, reply:async payload => { outcome.resolve(payload); await done.promise }}
    }
    await page.addInitScript(() => {
      localStorage.setItem('token','fixture'); localStorage.setItem('locale','en-US')
      window.EventSource = class { addEventListener() {} close() {} }
      const now = Date.now; window.fixtureOffset = 0; Date.now = () => now() + window.fixtureOffset
    })
    const expire = () => page.evaluate(() => { window.fixtureOffset += 15000 })
    page.on('pageerror',e => errors.push(e.message))
    await page.routeWebSocket('**/*',ws => ws.close())
    await page.route('**/*',async route => {
      const u = new URL(route.request().url()), k = u.pathname, q = u.searchParams
      if (route.request().method() !== 'GET') { writes.push(k); return route.abort() }
      if (u.origin !== origin) return route.abort()
      if (!k.startsWith('/api/')) {
        const f = path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return f.startsWith(dist+path.sep)&&fs.existsSync(f)?route.fulfill({path:f}):route.abort()
      }
      reads.push(k+u.search)
      const ok = data => route.fulfill({json:{code:200,data}})
      if (k === '/api/users/profile') return ok({id:13,role:'ADMIN',username:'Fixture'})
      if (k === users) {
        if (q.get('size') === '1') {
          assert.equal(q.get('page'),'1'); assert.equal(q.has('keyword'),false)
          if (q.get('status') !== 'disabled') return ok({items:[],total:({teacher:83,student:109})[q.get('role')] || 192})
          const plan = plans[count++]; assert(plan,'unexpected disabled-count read')
          plan.seen.resolve(); const result = await plan.outcome.promise
          if (result === 503) await route.fulfill({status:503,json:{message:'Synthetic count unavailable'}})
          else await ok(result)
          plan.done.resolve(); return
        }
        const role = q.get('role') || 'user'
        return ok({items:[{id:13,username:'Fixture '+role+' page '+q.get('page'),role:role==='user'?'student':role,status:'active'}],total:40,totalPages:2})
      }
      if (k.startsWith('/api/admin/')) return ok({items:[],total:0})
      return ok(/unread.*count/i.test(k)?0:[])
    })
    const main = page.getByRole('main'), disabled = main.locator('.glass-interactive').filter({has:page.getByText('Disabled users',{exact:true})}).last().locator('.text-3xl')
    const row = n => main.getByText('Fixture teacher page '+n,{exact:true})
    const alert = main.getByRole('alert'), retry = alert.getByRole('button',{name:'Retry',exact:true})
    const number = async n => { await disabled.filter({hasText:new RegExp('^'+n+'$')}).waitFor() }
    const first = nextDisabled(), url = origin+'/admin/people?tab=teachers&q=project&status=active'
    await page.goto(url,{waitUntil:'domcontentloaded'}); await first.seen
    if (after) { await row(1).waitFor(); await number('—'); await main.getByText('83',{exact:true}).waitFor() }
    else assert.equal(await row(1).count(),0)
    await first.reply(503); await alert.getByText('Synthetic count unavailable',{exact:true}).waitFor()
    if (after) {
      await row(1).waitFor()
      await main.locator('button[title="下一页"]:visible,button[title="Next"]:visible').first().click()
      await row(2).waitFor()
    } else assert.equal(await row(1).count(),0)
    // Simulate the same elapsed cache TTL on both implementations before recovery.
    await expire()
    const mark = reads.length, zero = nextDisabled()
    if (after) await retry.evaluate(b => { b.click(); b.click() }); else await retry.click()
    await zero.seen; await zero.reply({total:'0'}); await number(0)
    await row(after?2:1).waitFor(); await page.waitForLoadState('networkidle')
    const recovery = reads.slice(mark).filter(r => r.startsWith(users+'?'))
    const initialCounts = recovery.filter(r => new URL(origin+r).searchParams.get('size')==='1')
    assert.equal(initialCounts.length,after?1:4)
    assert.equal(recovery.length-initialCounts.length,after?0:3)
    if (after) {
      assert.equal(new URL(origin+initialCounts[0]).searchParams.get('status'),'disabled')
      assert.equal(await main.locator('.pg-current:visible').innerText(),'2')
      assert.equal(page.url(),url)
    }
    // Revisit the same SPA route with expired counts; malformed and zero differ.
    async function leave() {
      await page.getByRole('button',{name:'Courses',exact:true}).click()
      await page.waitForURL('**/admin/courses')
    }
    async function enter() { await page.goBack({waitUntil:'domcontentloaded'}); await page.waitForURL(url) }
    await leave(); await expire(); const bad = nextDisabled(); await enter(); await bad.seen; await bad.reply({})
    if (after) {
      await retry.waitFor(); await number('—'); await row(1).waitFor()
      // An earlier visit's successful reply must not populate the new visit's cache after failure.
      const old = nextDisabled(); await retry.click(); await old.seen; await leave()
      const newer = nextDisabled(); await enter(); await newer.seen; await newer.reply({total:null})
      await retry.waitFor(); await old.reply({total:99}); await page.waitForLoadState('networkidle'); await number('—')
      const mark = reads.length, valid = nextDisabled(); await retry.click(); await valid.seen; await valid.reply({total:17}); await number(17)
      assert.equal(reads.slice(mark).filter(r=>r.startsWith(users+'?')).length,1)
      await leave(); const cached = count; await enter(); await number(17); assert.equal(count,cached)
    } else await number(0)
    assert.equal(count,plans.length); assert.deepEqual(writes,[]); assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode,recoveryCountReads:initialCounts.length,recoveryTableReads:recovery.length-initialCounts.length,disabledReads:count,nonGET:writes.length,pageErrors:errors.length}))
  } finally { await browser.close() }
}
const timeout = setTimeout(()=>{console.error('People count fixture exceeded time budget');process.exit(1)},90000)
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(timeout))
