// Notification Center UI only; intercept every request. Never deliver or mutate notifications.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir, mode] = process.argv.slice(2), dist = path.resolve(dir)
assert(['before','after'].includes(mode))
const after = mode === 'after', origin = 'http://127.0.0.1:39217'
async function check(browser, kind) {
  const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce'})
  page.setDefaultTimeout(45000)
  const list=[], writes=[], errors=[], counts=[]
  let held=false, release, signalArrival
  const gate=new Promise(r=>release=r), arrival=new Promise(r=>signalArrival=r)
  const first = ['first','malformed','business'].includes(kind)
  let fail = first ? 'all:1:20' : null
  try {
    await page.addInitScript(() => {
      localStorage.setItem('token','fixture-only'); localStorage.setItem('locale','zh-CN')
      window.EventSource=class { addEventListener(){} close(){} }
      // The bell polls unread count every 30s independently of the list. Hold that clock
      // so an unrelated heartbeat cannot be attributed to a Retry under slow CI load.
      const interval=window.setInterval.bind(window)
      window.setInterval=(cb,ms,...args)=>interval(cb,ms===30000?3600000:ms,...args)
    })
    page.on('pageerror', e=>errors.push(e.message))
    await page.routeWebSocket('**/*', ws=>ws.close())
    await page.route('**/*', async route=>{
      const req=route.request(), u=new URL(req.url()), p=u.pathname
      if(req.method()!=='GET'){writes.push(req.method()+' '+p);return route.abort()}
      if(u.origin!==origin)return route.abort()
      if(!p.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
        return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
      }
      let data={}
      if(p==='/api/users/profile') data={id:'21',username:'Fixture Student',role:'STUDENT'}
      if(p==='/api/notifications/my'){
        const q=u.searchParams, type=q.get('type')||'all', pg=Number(q.get('page')), size=Number(q.get('size'))
        const key=[type,pg,size].join(':'); list.push(q.toString())
        if(held && key==='system:2:20'){signalArrival();await gate;return route.fulfill({status:503,json:{code:503,message:'stale fixture'}})}
        if(fail===key && kind==='malformed') return route.fulfill({json:{code:200,data:null}})
        if(fail===key && kind==='business') return route.fulfill({json:{code:409,message:'fixture failed'}})
        if(fail===key)return route.fulfill({status:503,json:{code:503,message:'fixture unavailable'}})
        const total=first?0:41
        data={page:pg,size,total,totalPages:Math.ceil(total/size),items:Array.from({length:Math.min(size,Math.max(0,total-(pg-1)*size))},(_,i)=>({
          id:String((pg-1)*size+i+1), title:'Fixture',content:type+' row '+((pg-1)*size+i+1), type:'system',priority:'normal',isRead:true,createdAt:'2026-01-01T00:00:00Z'
        }))}
      }
      if(p==='/api/notifications/stats'||p.endsWith('/unread/count')){counts.push(p);data={unreadCount:0}}
      return route.fulfill({json:{code:200,data}})
    })
    const center=page.locator('.notification-center'), rows=center.locator('.notification-content'),
      empty=center.locator('.empty-state'), err=center.locator('[role=alert]'), retry=err.getByRole('button',{name:'重试'}),
      pg=center.locator('.pg-current'), next=center.locator('button.pg-btn').nth(2)
    const settled=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    async function action(fn) {
      const finished=page.waitForEvent('requestfinished',r=>new URL(r.url()).pathname==='/api/notifications/my')
      await fn();await finished;await settled()
    }
    await page.goto(origin+'/student/notifications',{waitUntil:'domcontentloaded'})
    if(first){
      await (after?err:empty).waitFor()
      assert.equal(await rows.count(),0); assert.equal(await empty.count(),after?0:1)
      if(after) {
        const n=counts.length;fail=null;await action(()=>retry.click())
        await empty.waitFor();assert.equal(await err.count(),0);assert.equal(counts.length,n)
        assert.equal(list.at(-1),list.at(-2))
      }
    }else{
      await rows.first().waitFor()
      const type=center.locator('.notification-header .ui-pill--select').first()
      await type.click()
      await action(()=>page.locator('.ui-popover-menu').getByRole('button',{name:'系统',exact:true}).click())
      assert.equal(await rows.first().innerText(),'system row 1')
      if(kind==='filter'){
        fail='course:1:20'
        await type.click();await action(()=>page.locator('.ui-popover-menu').getByRole('button',{name:'课程',exact:true}).click())
        await (after?err:empty).waitFor()
        assert.equal(await rows.count(),0)
        if(after){
          fail=null;await action(()=>retry.click());assert.equal(list.at(-1),list.at(-2));assert.equal(await rows.first().innerText(),'course row 1')
        }
      }else{
        fail=kind==='size'?'system:1:10':'system:2:20'
        if(kind==='size'){
          await center.locator('.notification-list .ui-pill--select').click()
          await action(()=>page.locator('.ui-popover-menu').getByRole('button',{name:'10',exact:true}).click())
          assert.equal(await center.locator('.notification-list .ui-pill--select').innerText(),after?'20':'10')
          assert.equal(await rows.count(),after?20:0)
        }else{
          await action(()=>next.click())
          assert.equal(await pg.innerText(),after?'1':'2')
          assert.equal(await rows.first().innerText(),'system row 1')
        }
        if(after && kind==='stale'){
          held=true;await retry.click()
          await Promise.race([arrival,page.waitForTimeout(30000).then(()=>{throw Error('retry did not start')})])
          await type.click()
          await action(()=>page.locator('.ui-popover-menu').getByRole('button',{name:'课程',exact:true}).click())
          const finished=page.waitForEvent('requestfinished',r=>r.url().includes('page=2&size=20&type=system'))
          release();await finished;await settled()
          assert.equal(await err.count(),0);assert.equal(await pg.innerText(),'1')
          assert.equal(await rows.first().innerText(),'course row 1')
        }else if(after){
          const n=counts.length
          await action(()=>retry.click());await err.waitFor();assert.equal(list.at(-1),list.at(-2))
          fail=null;await action(()=>retry.click())
          assert.equal(list.at(-1),list.at(-2));assert.equal(await err.count(),0);assert.equal(counts.length,n)
          assert.equal(await rows.first().innerText(),kind==='size'?'system row 1':'system row 21')
          assert.equal(await pg.innerText(),kind==='size'?'1':'2');assert.equal(await rows.count(),kind==='size'?10:20)
          const q=list.at(-1);await action(()=>center.getByRole('button',{name:'刷新',exact:true}).click())
          assert.equal(list.at(-1),q)
        }
      }
    }
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log('PASS notification page',mode,kind,JSON.stringify({list,writes:0,pageErrors:0}))
  }finally{release();await page.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
const all=['page','size','first','filter',...(after?['stale','malformed','business']:[])]
const selected=process.argv.slice(4)
for(const k of selected.includes('--smoke')?['page','first']:selected.length?selected:all){
  assert(all.includes(k));await check(b,k)
}
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
