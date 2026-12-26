// Built Vue entry point; only synthetic loopback reads, never a real account or backend.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after'
assert(['before', 'after'].includes(mode))
const origin = 'http://127.0.0.1:31512', posts = '/api/admin/community/posts'
const core = fs.readdirSync(path.join(dist, 'assets')).find(f => /^echartsCore-.*\.js$/.test(f))
assert(core)
function deferred() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return {promise, resolve}
}
async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE, headless:true, args:['--no-sandbox','--disable-dev-shm-usage']})
  try {
    const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
    page.setDefaultTimeout(8000)
    const reads = [], writes = [], errors = [], drafts = []
    let draftIndex = 0, published = 6, deleted = 3
    function nextDraft() {
      const seen=deferred(), result=deferred(), done=deferred()
      drafts.push({seen,result,done})
      return {seen:seen.promise,reply:async payload=>{result.resolve(payload);await done.promise}}
    }
    const first = nextDraft()
    page.on('pageerror', e=>errors.push(e.message))
    await page.addInitScript(()=>{
      localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US')
      window.EventSource = class {addEventListener(){} close(){}}
      const now=Date.now; window.fixtureClockOffset=0; Date.now=()=>now()+window.fixtureClockOffset
    })
    await page.routeWebSocket('**/*',ws=>ws.close())
    await page.route('**/*', async route=>{
      const u=new URL(route.request().url()), k=u.pathname
      if (route.request().method()!=='GET'){writes.push(k);return route.abort()}
      if(u.origin!==origin)return route.abort()
      if(!k.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return f.startsWith(dist+path.sep)&&fs.existsSync(f)?route.fulfill({path:f}):route.abort()
      }
      reads.push(k+u.search)
      const ok=data=>route.fulfill({json:{code:200,data}})
      if(k===posts){
        const q=u.searchParams, status=q.get('status')
        assert.equal(q.get('size'),'1');assert.equal(q.get('page'),'1');assert.equal(q.get('includeDeleted'),'true')
        if(status==='published'||status==='deleted')return ok({items:[],total:status==='published'?published:deleted})
        assert.equal(status,'draft')
        const plan=drafts[draftIndex++];assert(plan,'unexpected draft read')
        plan.seen.resolve();const payload=await plan.result.promise
        if(payload===503)await route.fulfill({status:503,json:{message:'Synthetic draft failure'}})
        else await ok(payload)
        plan.done.resolve();return
      }
      if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
      if(k==='/api/admin/dashboard/overview')return ok({users:{total:184},courses:{total:51}})
      if(k==='/api/admin/ability-reports')return ok({total:123})
      if(k.startsWith('/api/admin/'))return ok({items:[],total:1})
      return ok(/unread.*count/i.test(k)?0:[])
    })
    const root=page.getByRole('main'), title='Post status distribution'
    const trend=root.getByText('Last 180 days: Active / New / Enrollments',{exact:true})
    const panel=root.locator('.panel-v2').filter({has:page.getByText(title,{exact:true})}).last()
    const refresh=root.getByRole('button',{name:'Refresh',exact:true})
    const retry=panel.getByRole('button',{name:'Retry',exact:true})
    const expire=()=>page.evaluate(()=>{window.fixtureClockOffset+=15000})
    async function validPie(expected) {
      await panel.locator('.pie-chart canvas').waitFor()
      await page.waitForFunction(async({core,expected,title})=>{
        const api=Object.values(await import('/assets/'+core)).find(x=>x&&typeof x.getInstanceByDom==='function')
        const label=[...document.querySelectorAll('main .text-sm')].find(n=>n.textContent===title)
        const node=label?.closest('.panel-v2')?.querySelector('.pie-chart')
        if(!node)return false
        const values=api?.getInstanceByDom(node)?.getOption()?.series?.[0]?.data?.map(d=>d.value)
        return JSON.stringify(values)===JSON.stringify(expected)
      },{core,expected,title})
    }
    async function otherPanels() {
      await trend.waitFor();await root.getByText('184',{exact:true}).waitFor()
      await root.getByText('123',{exact:true}).waitFor()
      await root.locator('.trend-area-chart canvas').waitFor()
    }
    await page.goto(origin+'/admin/console',{waitUntil:'domcontentloaded'})
    await first.seen
    if(after){await otherPanels();await panel.getByRole('status').waitFor();assert.equal(await panel.locator('canvas').count(),0)}
    else assert.equal(await trend.count(),0)
    await first.reply(503)
    if(after){await retry.waitFor();await otherPanels();assert.equal(await panel.locator('canvas').count(),0)}
    else {await root.getByRole('alert').getByText('Synthetic draft failure',{exact:true}).waitFor();assert.equal(await trend.count(),0)}
    const initial=reads.length, zero=nextDraft()
    if(after)await retry.evaluate(button=>{button.click();button.click()})
    else await root.getByRole('alert').getByRole('button',{name:'Retry'}).click()
    await zero.seen;await zero.reply({total:'0'});await validPie([6,0,3]);await otherPanels()
    const recoveryReads=reads.slice(initial)
    assert.equal(recoveryReads.length,after?1:6)
    assert.equal(recoveryReads.filter(r=>r.startsWith(posts+'?')).length,1)
    // A malformed HTTP-200 payload must not be shown or cached as a genuine zero.
    await expire();const malformed=nextDraft();await refresh.click();await malformed.seen;await malformed.reply({items:[]})
    if(after){
      await retry.waitFor();await otherPanels();assert.equal(await panel.locator('canvas').count(),0)
      // Retry A returns only after reload B fails. A may neither repaint nor poison cache.
      const stale=nextDraft();await retry.click();await stale.seen
      const newer=nextDraft();await refresh.click();await newer.seen;await newer.reply({total:null});await retry.waitFor()
      await stale.reply({total:99});await page.waitForLoadState('networkidle')
      await retry.waitFor();assert.equal(await panel.locator('canvas').count(),0)
      const at=reads.length,recovered=nextDraft();await retry.click();await recovered.seen;await recovered.reply({total:7})
      await validPie([6,7,3]);assert.equal(reads.length-at,1)
      // Cache hits keep all three valid counts during a same-window refresh.
      const postReads=()=>reads.filter(r=>r.startsWith(posts+'?')).length
      const warm=postReads();await refresh.click();await page.waitForLoadState('networkidle');await validPie([6,7,3]);assert.equal(postReads(),warm)
      // An older visit cannot replace a successful count or its cache entry.
      await expire();const left=nextDraft();await refresh.click();await left.seen;await otherPanels()
      await page.getByRole('button',{name:'Courses',exact:true}).click();await page.waitForURL('**/admin/courses')
      const back=nextDraft();await page.getByRole('button',{name:'Console',exact:true}).click()
      await back.seen;await back.reply({total:12});await validPie([6,12,3])
      await left.reply({total:31});await page.waitForLoadState('networkidle')
      const warmAgain=postReads();await refresh.click();await page.waitForLoadState('networkidle');await validPie([6,12,3]);assert.equal(postReads(),warmAgain)
      // A verified all-zero result is empty, not a failed read or three equal pie wedges.
      published=deleted=0;await expire();const empty=nextDraft();await refresh.click();await empty.seen;await empty.reply({total:0})
      await panel.getByText('No published, draft, or deleted posts.',{exact:true}).waitFor()
      assert.equal(await retry.count(),0);assert.equal(await panel.locator('canvas').count(),0);await otherPanels()
    } else await validPie([6,0,3])
    assert.equal(draftIndex,drafts.length);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode,draftReads:draftIndex,recoveryReads,nonGET:writes.length,pageErrors:errors.length}))
  } finally {await browser.close()}
}
const timeout=setTimeout(()=>{console.error('Fixture exceeded time budget');process.exit(1)},90000)
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(timeout))
