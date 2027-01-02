// Run against the built Vue application. Only synthetic, intercepted loopback GETs.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert(['before','after'].includes(mode))
const origin = 'http://127.0.0.1:31498', endpoint = '/api/admin/ability-reports'
const after = mode === 'after'
function deferred() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}
async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true, args: ['--no-sandbox','--disable-dev-shm-usage'] })
  try {
    const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1440,height:900}})
    page.setDefaultTimeout(8000)
    const reads = [], writes = [], errors = [], plans = []
    let reportReads = 0
    function nextReport() {
      const received = deferred(), response = deferred(), delivered = deferred()
      plans.push({received,response,delivered})
      return { received:received.promise, reply:async payload => {response.resolve(payload); await delivered.promise} }
    }
    const first = nextReport()
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(() => { localStorage.setItem('token','fixture'); localStorage.setItem('locale','en-US'); window.EventSource = class {addEventListener(){} close(){}} })
    await page.routeWebSocket('**/*', ws => ws.close())
    await page.route('**/*', async route => {
      const u = new URL(route.request().url()), k = u.pathname
      if (route.request().method() !== 'GET') {writes.push(k); return route.abort()}
      if (u.origin !== origin) return route.abort()
      if (!k.startsWith('/api/')) {
        const f = path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return f.startsWith(dist+path.sep) && fs.existsSync(f) ? route.fulfill({path:f}) : route.abort()
      }
      reads.push(k+u.search)
      const ok = data => route.fulfill({json:{code:200,data}})
      if (k === endpoint) {
        assert.equal(u.searchParams.get('page'),'1'); assert.equal(u.searchParams.get('size'),'1')
        const plan = plans[reportReads++]
        assert(plan,'unexpected report GET')
        plan.received.resolve()
        const payload = await plan.response.promise
        if (payload === 503) await route.fulfill({status:503,json:{message:'Synthetic report read failure'}})
        else await ok(payload)
        plan.delivered.resolve()
        return
      }
      if (k === '/api/users/profile') return ok({id:12, role:'ADMIN',username:'Fixture'})
      if (k === '/api/admin/dashboard/overview') return ok({users:{total:184},courses:{total:51},community:{posts:23}})
      if (k === '/api/admin/dashboard/ai-usage-overview') return ok({users:[],summary:{}})
      if (k === '/api/admin/dashboard/ability-radar-overview') return ok({dimensions:[]})
      if (k.startsWith('/api/admin/')) return ok({items:[],total:4})
      return ok(/unread.*count/i.test(k)?0:[])
    })
    const root = page.getByRole('main')
    const card = root.locator('.glass-regular').filter({has:page.getByText('Ability reports',{exact:true})}).filter({has:page.locator('.text-3xl')}).last()
    const waitValue = n => card.locator('.text-3xl').filter({hasText:new RegExp('^'+n+'$')}).waitFor()
    const chart = root.getByText('Last 180 days: Active / New / Enrollments',{exact:true})
    const refresh = root.getByRole('button',{name:'Refresh',exact:true})
    const retry = root.getByRole('alert').getByRole('button',{name:'Retry',exact:true})
    const other = () => reads.filter(x=>!x.startsWith(endpoint+'?'))
    const count = prefix => reads.filter(x=>x.startsWith(prefix)).length
    await page.goto(origin+'/admin/console',{waitUntil:'domcontentloaded'})
    await first.received
    await waitValue(after?'—':'0')
    if (after) await chart.waitFor(); else assert.equal(await chart.count(),0)
    await first.reply(503)
    await chart.waitFor()
    await waitValue(after?'—':'0')
    const users = root.getByText('184',{exact:true})
    await users.waitFor()
    assert.equal(count('/api/admin/community/posts?'),3)
    const coreCount = count('/api/admin/dashboard/')
    const initialReads = reads.length
    const validZero = nextReport()
    if (after) {
      await root.getByText('The ability report count is unavailable.',{exact:true}).waitFor()
      const beforeRetry = other()
      // Two synchronous activations must still start only one retry.
      await retry.evaluate(button => {button.click(); button.click()}); await validZero.received; await waitValue('—'); await chart.waitFor()
      await validZero.reply({items:[],total:0}); await waitValue('0')
      assert.deepEqual(other(),beforeRetry)
    } else {
      assert.equal(await retry.count(),0)
      await refresh.click(); await validZero.received; await validZero.reply({items:[], total:0}); await chart.waitFor()
    }
    assert.equal(reportReads,2); assert.equal(await retry.count(),0)
    const recoveryReads = reads.slice(initialReads)
    if (after) {
      assert.equal(count('/api/admin/dashboard/'),coreCount)
      assert.equal(recoveryReads.length,1)
    } else {
      assert.equal(count('/api/admin/dashboard/'),coreCount+3)
      assert(recoveryReads.some(x=>x.startsWith('/api/admin/analytics/series/overview?')))
    }
    // A delayed report on refresh must not overwrite a newer report or block charts.
    const stale = nextReport()
    await refresh.click(); await stale.received; await waitValue(after?'—':'0')
    if (after) {
      await chart.waitFor()
      const fresh = nextReport()
      await refresh.click(); await fresh.received; await fresh.reply({total:'19'}); await waitValue('19')
      await stale.reply(503); await page.waitForLoadState('networkidle')
      await waitValue('19'); assert.equal(await retry.count(),0)
      // A malformed successful payload is unknown, not empty. Retry must remain isolated.
      const malformed = nextReport()
      await refresh.click(); await malformed.received; await malformed.reply({items:[],total:null})
      await retry.waitFor(); await waitValue('—')
      const beforeLocal = other(), local = nextReport()
      await retry.click(); await local.received
      assert.deepEqual(other(),beforeLocal)
      // Navigate away and back via the actual SPA dock, then deliver the old retry.
      await page.getByRole('button',{name:'Courses',exact:true}).click()
      await page.waitForURL('**/admin/courses')
      const revisit = nextReport()
      await page.getByRole('button',{name:'Console',exact:true}).click()
      await revisit.received; await revisit.reply({total:31}); await waitValue('31')
      await local.reply({total:127}); await page.waitForLoadState('networkidle'); await waitValue('31')
      await chart.waitFor(); await users.waitFor(); assert.equal(await retry.count(),0)
      assert.equal(reportReads,7)
    } else {
      await stale.reply({total:19}); await waitValue('19')
    }
    assert.deepEqual(writes,[]); assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode,reportReads,recoveryReads,apiGets:reads.length,nonGET:writes.length,pageErrors:errors.length}))
  } finally { await browser.close() }
}
const timeout = setTimeout(()=>{console.error('Fixture exceeded time budget');process.exit(1)},120000)
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(timeout))
