// Compare real production bundles with intercepted synthetic loopback reads only.
'use strict'
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const mode = process.argv[3], after = mode === 'after', dist = path.resolve(process.argv[2])
assert(['before','after'].includes(mode))
const origin = 'http://127.0.0.1:31514', ai = '/api/admin/dashboard/ai-usage-overview'
function deferred() {
  let resolve
  const promise = new Promise(r => {resolve = r})
  return {promise, resolve}
}
async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
  try {
    const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
    page.setDefaultTimeout(8000)
    const calls=[], writes=[], errors=[], queue=[]
    function request(days) {
      const seen = deferred(), reply = deferred(), done = deferred()
      queue.push({days,seen,reply,done})
      return {seen:seen.promise, send: async data=>{reply.resolve(data);await done.promise}}
    }
    const initial=request(180)
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class {addEventListener(){}close(){}}})
    await page.routeWebSocket('**/*',ws=>ws.close())
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url()), k=u.pathname
      if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
      if(u.origin!==origin)return r.abort()
      if(!k.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()
      }
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(k.startsWith('/api/admin/'))calls.push(k+u.search)
      if(k===ai){
        const plan=queue.shift();assert(plan,'unexpected AI GET')
        assert.equal(u.searchParams.get('days'),String(plan.days));assert.equal(u.searchParams.get('limit'),'20')
        plan.seen.resolve();const data=await plan.reply.promise
        if(data===503)await r.fulfill({status:503,json:{message:'Synthetic AI read failed'}})
        else await ok(data)
        plan.done.resolve();return
      }
      if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
      if(k==='/api/admin/dashboard/overview')return ok({users:{total:1000+Number(u.searchParams.get('days'))}})
      if(k==='/api/admin/ability-reports')return ok({total:29})
      if(k==='/api/admin/community/posts')return ok({items:[],total:3})
      if(k.startsWith('/api/admin/'))return ok({})
      return ok(/unread.*count/i.test(k)?0:[])
    })
    const root=page.getByRole('main')
    const title=root.getByText('AI usage ranking (visits)',{exact:true})
    const panel=title.locator('xpath=ancestor::*[contains(@class,"panel-v2")][1]')
    const refresh=root.getByRole('button',{name:'Refresh',exact:true})
    const retry=panel.getByRole('button',{name:'Retry',exact:true})
    const picker=root.locator('button.ui-pill--select')
    async function select(d){await picker.click();await page.locator('.ui-popover-menu').getByRole('button',{name:d+' days',exact:true}).click()}
    async function core(d){
      await root.getByText('Last '+d+' days: Active / New / Enrollments',{exact:true}).waitFor()
      await root.getByText(String(1000+d),{exact:true}).waitFor()
      await root.getByText('29',{exact:true}).waitFor()
      await root.locator('.trend-area-chart canvas').waitFor()
    }
    const rows=(name,n)=>({users:[{userId:91,username:name,role:'teacher',messageCount:n}],summary:{messageCount:n}})
    const row=name=>panel.getByText('#1 '+name+' (teacher)',{exact:true})
    const key=r=>new URL(r,origin).pathname
    await page.goto(origin+'/admin/console',{waitUntil:'domcontentloaded'});await initial.seen
    if(after){
      await core(180);await panel.getByRole('status').waitFor()
      assert.equal(await panel.getByText('Messages',{exact:true}).count(),0)
      assert.equal(calls.filter(v=>key(v)==='/api/admin/community/posts').length,3)
    }else{
      await root.getByRole('status').waitFor()
      assert.equal(await refresh.isDisabled(),true);assert.equal(await title.count(),0)
      assert.equal(calls.filter(v=>key(v)==='/api/admin/ability-reports').length,0)
    }
    await initial.send(503)
    if(after){await retry.waitFor();await core(180);await select(30)}
    else{await root.getByRole('alert').getByText('Synthetic AI read failed',{exact:true}).waitFor();assert.equal(await title.count(),0)}
    const mark=calls.length, zero=request(180)
    if(after)await retry.evaluate(b=>{b.click();b.click()})
    else await root.getByRole('alert').getByRole('button',{name:'Retry',exact:true}).click()
    await zero.seen
    if(after){await panel.getByRole('status').waitFor();await core(180)}
    await zero.send({users:[],summary:{conversationCount:0,messageCount:0,activeUsers:0}})
    await core(180);await panel.getByText('Messages',{exact:true}).waitFor()
    assert.equal(await panel.getByText('0',{exact:true}).count(),3)
    const recovery=calls.slice(mark).map(key)
    if(after){assert.deepEqual(recovery,[ai]);assert.match(await picker.innerText(),/30/)}
    else{
      assert.equal(recovery.filter(k=>k===ai).length,1)
      assert.equal(recovery.filter(k=>k==='/api/admin/dashboard/overview').length,1)
      assert.equal(recovery.filter(k=>k==='/api/admin/analytics/series/overview').length,1)
      assert.equal(recovery.filter(k=>k==='/api/admin/dashboard/ability-radar-overview').length,1)
    }
    if(after){
      // A (30) -> B (7) -> A (30): old success and old failure must not repaint new A.
      const a=request(30);await refresh.click();await a.seen;await core(30)
      await panel.getByRole('status').waitFor();assert.equal(await panel.getByText('Messages',{exact:true}).count(),0)
      await select(7);const b=request(7);await refresh.click();await b.seen;await core(7)
      await select(30);const next=request(30);await refresh.click();await next.seen;await core(30)
      await next.send(rows('Fresh',37));await row('Fresh').waitFor()
      await a.send(rows('Stale',99));await b.send(503);await page.waitForLoadState('networkidle')
      await row('Fresh').waitFor();assert.equal(await row('Stale').count(),0);assert.equal(await retry.count(),0)
      // Missing core payload is unknown, not a zero or a retained ranking.
      const malformed=request(30);await refresh.click();await malformed.seen;await core(30)
      assert.equal(await row('Fresh').count(),0);await malformed.send({code:500,message:'No data'})
      await retry.waitFor();assert.equal(await panel.getByText('0',{exact:true}).count(),0)
      const at=calls.length, fixed=request(30);await retry.click();await fixed.seen;await fixed.send(rows('Recovered',6))
      await row('Recovered').waitFor();assert.equal(calls.length-at,1)
    }
    assert.deepEqual(queue,[]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode, recovery, aiReads:calls.filter(v=>key(v)===ai), writes:writes.length,pageErrors:errors.length}))
  }finally{await browser.close()}
}
const timer=setTimeout(()=>{console.error('AI panel fixture timed out');process.exit(1)},85000)
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(timer))
