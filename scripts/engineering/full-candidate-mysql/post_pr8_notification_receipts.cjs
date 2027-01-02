// Real Center row + confirm + notification detail, with a synthetic transport only.
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir, mode, ...selection] = process.argv.slice(2)
assert(['before','after'].includes(mode))
const after = mode === 'after', origin = 'http://127.0.0.1:39508', dist = path.resolve(dir)
async function check(browser, scenario) {
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}})
  page.setDefaultTimeout(15000)
  let release
  const gate = new Promise(r=>release=r)
  const direct=scenario.startsWith('detail-'), removing=scenario.startsWith('delete-'), kind=scenario.replace(/^(read|delete|detail)-/,'')
  const operation = removing ? 'DELETE /api/notifications/6' : 'PUT /api/notifications/6/read'
  const stalePages=kind==='stale-once'?1:kind==='stale-twice'?2:0
  const okReceipt = stalePages>0 || ['null','no-data','duplicate','session-ok'].includes(kind)
  let staleReturned=0, attempts = 0, counts = 0, lists = 0, details = 0, statsReads = 0, statsBeforeDetail = -1, confirmed = false
  const errors = [], writes = []
  const row = ()=>({id:'6',title:'Fixture',content:'receipt row',type:'system',priority:'normal',isRead:confirmed,createdAt:'2026-01-01T01:00:00Z'})
  try {
    await page.addInitScript(()=>{
      localStorage.setItem('token','fixture');localStorage.setItem('locale','zh-CN')
      window.EventSource=class{addEventListener(){} close(){}}
    })
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog',d=>d.accept())
    await page.routeWebSocket('**/*',ws=>ws.close())
    await page.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),p=u.pathname
      if(u.origin!==origin)return route.abort()
      const ok=data=>route.fulfill({json:{code:200,data}})
      if(req.method()!=='GET'){
        writes.push(req.method()+' '+p)
        assert.equal(writes.at(-1),operation)
        const attempt=++attempts;await gate
        if(!okReceipt&&attempt===1){
          if(kind==='http')return route.fulfill({status:503,json:{message:'unavailable'}})
          if(kind==='refusal-envelope')return route.fulfill({json:{code:409,data:null,message:'refused'}})
          if(kind==='refusal'||kind==='session-refused')return route.fulfill({json:{code:409,message:'refused'}})
          if(kind==='object')return route.fulfill({json:{message:'missing code'}})
          if(kind==='payload')return ok({unexpected:true})
          if(kind==='string-code')return route.fulfill({json:{code:'200',message:'wrong type'}})
          throw Error('Unexpected scenario '+kind)
        }
        confirmed=true
        return kind==='no-data'?route.fulfill({json:{code:200,message:'ok'}}):ok(null)
      }
      if(!p.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
        return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
      }
      if(p==='/api/users/profile')return ok({id:'10',username:'fixture',role:'STUDENT'})
      if(p==='/api/notifications/my'){
        lists++
        const stale=removing&&confirmed&&staleReturned<stalePages
        if(stale)staleReturned++
        const items=removing&&confirmed&&!stale?[]:[row()]
        return ok({items,total:items.length,page:1,size:20,totalPages:items.length})
      }
      if(p==='/api/notifications/6'){if(details===0)statsBeforeDetail=statsReads;details++;return ok(row())}
      if(['/api/notifications/stats','/api/notifications/unread/count'].includes(p)){counts++;if(p.endsWith('/stats'))statsReads++;return ok({unreadCount:confirmed?0:1,totalCount:1})}
      return ok({})
    })
    await page.goto(origin+(direct?'/student/notifications/6':'/student/notifications'),{waitUntil:'networkidle'})
    const center=page.locator('.notification-center'),item=center.locator('.notification-item').filter({hasText:'receipt row'})
    const detailButton=page.getByRole('button',{name:'标记已读',exact:true})
    const click=()=>direct?detailButton.click():removing?item.getByTitle('删除',{exact:true}).click():item.click()
    const badge=page.locator('.notification-bell .glass-badge')
    const detail=page.locator('.max-w-3xl')
    const failure=page.getByText(removing?'删除通知失败。':'标记已读失败。',{exact:true})
    const done=r=>r.method()+' '+new URL(r.url()).pathname===operation
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    await (direct?detailButton:item).waitFor();await badge.filter({hasText:/^1$/}).waitFor()
    const startCounts=counts,startStats=statsReads,startLists=lists
    if(stalePages)await page.evaluate(()=>{
      const root=document.querySelector('.notification-center .notification-list')
      let removed=false;window.fixtureResurrections=0
      new MutationObserver(()=>{
        const present=!!root.querySelector('.notification-item')
        if(!present)removed=true
        if(removed&&present)window.fixtureResurrections++
      }).observe(root,{childList:true,subtree:true})
    })
    const entered=page.waitForRequest(done),finish=page.waitForEvent('requestfinished',done)
    await click();await entered
    if(kind==='duplicate'){
      const duplicate=!after&&page.waitForRequest(done)
      await click();if(duplicate)await duplicate
    }
    if(kind.startsWith('session'))await page.evaluate(()=>localStorage.setItem('token','new-fixture'))
    release();await finish
    if(direct){
      if(!okReceipt){
        await settle();assert(await detailButton.isEnabled());await detail.getByText('未读',{exact:true}).waitFor()
        assert.equal(counts,startCounts);assert.equal(await badge.innerText(),'1');assert.equal(attempts,1)
        await click();
      }
      await detail.getByText('已读',{exact:true}).waitFor();await badge.waitFor({state:'hidden'})
      assert.equal(attempts,okReceipt?1:2);assert.equal(details,1)
    }else if(after&&kind.startsWith('session')){
      await settle();await settle()
      assert.equal(new URL(page.url()).pathname,'/student/notifications')
      assert.equal(await badge.innerText(),'1');assert.equal(await item.locator('.unread').count(),1)
      assert.equal(await failure.count(),0);assert.equal(details,0);assert.equal(counts,startCounts);assert.equal(lists,startLists)
    }else if(removing){
      if(stalePages){
        if(kind==='stale-twice'){
          const alert=center.getByRole('alert')
          await alert.waitFor();assert.equal(lists-startLists,2);assert.equal(await item.count(),0);assert.equal(await center.locator('.pg-current').count(),0)
          await alert.getByRole('button',{name:'重试'}).click()
        }
        await center.locator('.empty-state').waitFor();assert.equal(lists-startLists,stalePages+1)
        assert.equal(await page.evaluate(()=>window.fixtureResurrections),0);assert.equal(attempts,1)
        assert.equal(staleReturned,stalePages)
      }else if(after&&!okReceipt){
        await failure.waitFor();assert.equal(await item.count(),1);assert.equal(await badge.innerText(),'1');assert.equal(counts,startCounts);assert.equal(lists,startLists)
        assert.equal(writes.length,1)
        await click();await page.getByText('通知已删除',{exact:true}).waitFor();await item.waitFor({state:'hidden'});assert.equal(attempts,2)
      }else{
        await page.getByText('通知已删除',{exact:true}).waitFor();assert.equal(await item.count(),0)
        assert.equal(await failure.count(),0)
      }
    }else{
      await page.waitForURL(url=>url.pathname==='/student/notifications/6');await detail.getByText(okReceipt?'已读':'未读',{exact:true}).waitFor()
      if(after&&!okReceipt){
        await failure.waitFor();assert.equal(await badge.innerText(),'1');assert.equal(statsBeforeDetail,startStats)
        await page.getByRole('button',{name:'返回通知中心'}).click();await item.waitFor();assert.equal(await item.locator('.unread').count(),1)
        await click();await page.waitForURL(url=>url.pathname==='/student/notifications/6');await detail.getByText('已读',{exact:true}).waitFor()
        await badge.waitFor({state:'hidden'});assert.equal(attempts,2)
      }else if(!after&&!okReceipt){
        // Bell mounts a new counter on navigation, but only a falsely confirmed receipt refreshes stats.
        assert.equal(statsBeforeDetail-startStats,1);assert.equal(await failure.count(),0)
      }else{
        await badge.waitFor({state:'hidden'});assert.equal(attempts,kind==='duplicate'&&!after?2:1);assert.equal(await failure.count(),0)
      }
    }
    assert(writes.every(x=>x===operation));assert.deepEqual(errors,[])
    console.log('PASS',mode,scenario,JSON.stringify({writes:writes.length,counts:counts-startCounts,details,lists:lists-startLists}))
  }finally{release();await page.close()}
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--disable-gpu','--disable-software-rasterizer']})
 try{
  const cases=after?['read-null','read-no-data','read-refusal','read-refusal-envelope','read-http','read-object','read-payload','read-string-code','read-duplicate','read-session-ok','read-session-refused','delete-object','delete-payload','delete-string-code','detail-duplicate','detail-refusal','detail-http','delete-stale-once','delete-stale-twice']:['read-refusal','read-object','read-duplicate','delete-object']
  for(const k of selection.length?selection:cases)await check(b,k)
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
