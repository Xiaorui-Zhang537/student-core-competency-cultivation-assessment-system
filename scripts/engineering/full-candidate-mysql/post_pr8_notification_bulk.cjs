// A real Notification Center click, backed only by intercepted synthetic receipts.
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [distArg, mode, ...options] = process.argv.slice(2)
const dist = path.resolve(distArg), origin = 'http://127.0.0.1:39227'
assert(['before','after'].includes(mode))
const after = mode === 'after'
const gate = () => { let release; const wait = new Promise(r => release = r); return {wait,release} }
const receipt = (i,isRead=false) => ({id:String(i), type:'system', priority:'normal', title:'Fixture', content:'row '+i, isRead, createdAt:'2026-01-01T01:00:00Z'})
async function check(browser, kind) {
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(25000)
  const receipts = Array.from({length:13},(_,i)=>receipt(i+1,i===12))
  const list=[], writes=[], errors=[], counts=[]
  const mutation=gate(), snapshot=gate(), second=gate()
  let committed=false, hold=false, holdNext=false, fail=false
  try {
    await page.addInitScript(() => {
      localStorage.setItem('token','fixture-only'); localStorage.setItem('locale','zh-CN')
      window.EventSource=class {
        handlers={}; get [Symbol.toStringTag](){return 'EventSource'}
        addEventListener(k,fn){this.handlers[k]=fn;if(k==='stats')window.fixtureStream=this}
        close(){}
      }
      const interval=window.setInterval.bind(window)
      window.setInterval=(cb,ms,...args)=>interval(cb,ms===30000?3600000:ms,...args)
    })
    page.on('pageerror',e=>errors.push(e.message))
    await page.routeWebSocket('**/*',ws=>ws.close())
    await page.route('**/*',async route=>{
      const req=route.request(), u=new URL(req.url()), p=u.pathname
      if(u.origin!==origin)return route.abort()
      if(req.method()!=='GET'){
        writes.push(req.method()+' '+p)
        if(writes.at(-1)!=='PUT /api/notifications/all/read')return route.abort()
        await mutation.wait
        if(kind==='business')return route.fulfill({json:{code:409,message:'fixture refused'}})
        if(kind==='malformed')return route.fulfill({json:{code:200,data:{}}})
        if(kind==='invalid-count')return route.fulfill({json:{code:200,data:{markedCount:-1}}})
        if(kind==='put-failure')return route.fulfill({status:503,json:{code:503,message:'fixture refused'}})
        receipts.forEach(r=>r.isRead=true);committed=true
        return route.fulfill({json:{code:200,data:{markedCount:12}}})
      }
      if(!p.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
        return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
      }
      let data={}
      if(p==='/api/users/profile')data={id:'21',username:'Fixture Student',role:'STUDENT'}
      if(p.includes('/notifications/')&&(p.endsWith('/stats')||p.endsWith('/unread/count'))){
        counts.push(p);data={unreadCount:receipts.filter(r=>!r.isRead).length}
      }
      if(p==='/api/notifications/my'){
        const q=Object.fromEntries(u.searchParams);list.push(q)
        const rows=receipts.filter(r=>(!q.isRead||String(r.isRead)===q.isRead)&&(!q.type||r.type===q.type)&&(!q.priority||r.priority===q.priority))
        const pg=Number(q.page),size=Number(q.size)
        data={items:rows.slice((pg-1)*size,pg*size).map(r=>({...r})),page:pg,size,total:rows.length,totalPages:Math.ceil(rows.length/size)}
        if(committed&&hold&&q.isRead==='false'){hold=false;await snapshot.wait}
        else if(committed&&holdNext&&q.isRead==='false'){holdNext=false;await second.wait}
        if(committed&&(fail||kind==='session-fail'))return route.fulfill({status:503,json:{code:503,message:'fixture list unavailable'}})
      }
      return route.fulfill({json:{code:200,data}})
    })
    const center=page.locator('.notification-center'), rows=center.locator('.notification-content'),
      centerMark=center.getByRole('button',{name:'全部标记已读',exact:true}), sel=center.locator('.notification-header .ui-pill--select'),
      total=center.locator('.notification-list span.whitespace-nowrap').filter({hasText:/^共/}), err=center.locator('[role=alert]')
    const pathis=(r,p)=>new URL(r.url()).pathname===p
    const nextList=()=>page.waitForEvent('requestfinished',r=>pathis(r,'/api/notifications/my'))
    const settled=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    async function openChoice(control,name){
      await control.click({noWaitAfter:true}); const done=nextList()
      await page.locator('.ui-popover-menu').getByRole('button',{name,exact:true}).click({noWaitAfter:true});await done;await settled()
    }
    await page.goto(origin+'/student/notifications',{waitUntil:'domcontentloaded'})
    await page.addStyleTag({content:'*,*::before,*::after{animation:none!important;transition:none!important;backdrop-filter:none!important;filter:none!important;box-shadow:none!important}'})
    await rows.first().waitFor()
    let mark=centerMark
    if(kind==='bell-duplicate'){
      const done=nextList();await page.getByRole('button',{name:'通知中心',exact:true}).click({noWaitAfter:true});await done;await settled()
      mark=page.locator('.notification-dropdown').getByRole('button',{name:'全部标记已读',exact:true})
    }else if(kind!=='unfiltered'){
      await openChoice(sel.nth(1),kind==='read'?'已读':'未读')
      if(['unread','retry'].includes(kind)){
        await openChoice(sel.nth(0),'系统');await openChoice(sel.nth(2),'普通')
        await openChoice(center.locator('.notification-list .ui-pill--select'),'10')
      }
    }
    if(kind==='unread'||kind==='retry'){
      const done=nextList();await center.locator('button.pg-btn').nth(2).click({noWaitAfter:true});await done;await settled()
      assert.equal(await rows.first().innerText(),'row 11')
    }
    let last=list.at(-1), initialTotal=await total.innerText()
    const initialLength=list.length, initialRows=await rows.count()
    const putDone=page.waitForEvent('requestfinished',r=>pathis(r,'/api/notifications/all/read'))
    await mark.click({noWaitAfter:true})
    if(kind==='bell-duplicate'){
      // The teleported popup closes on click. Reopen it while the first PUT is still held.
      await page.locator('.notification-dropdown').waitFor({state:'hidden'})
      const openRead=nextList();await page.getByRole('button',{name:'通知中心',exact:true}).click({noWaitAfter:true})
      await openRead;await mark.click({noWaitAfter:true})
    }
    if(kind==='duplicate'&&after){
      assert.equal(await mark.isDisabled(),true)
      const box=await mark.boundingBox();await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
    }
    if(kind==='pending-filter'){
      await openChoice(sel.nth(1),'已读');last=list.at(-1);assert.equal(await rows.count(),1)
    }
    fail=['retry','retry-session'].includes(kind);hold=['stale','sse','sse-burst','session','session-fail'].includes(kind)
    const heldQuery = hold && after ? page.waitForRequest(r=>pathis(r,'/api/notifications/my')) : null
    const refreshed=after && !['unfiltered','bell-duplicate','put-failure','business','malformed','invalid-count'].includes(kind)&&!hold ? nextList() : null
    const countRead=!['put-failure','business','malformed','invalid-count'].includes(kind)?page.waitForEvent('requestfinished',r=>pathis(r,'/api/notifications/unread/count')):null
    mutation.release();await putDone;if(countRead)await countRead
    if(refreshed)await refreshed;await settled()
    assert.deepEqual(writes,['PUT /api/notifications/all/read'])
    if(!after || ['unfiltered','bell-duplicate','put-failure','business','malformed','invalid-count'].includes(kind)){
      assert.equal(list.length,initialLength+(['pending-filter','bell-duplicate'].includes(kind)?1:0))
      assert.equal(await rows.count(),initialRows);assert.equal(await total.innerText(),initialTotal)
      if(kind==='unread')assert.match(await rows.first().innerText(),/row 11/)
      if(['put-failure','business','malformed','invalid-count'].includes(kind))assert.equal(await mark.isEnabled(),true)
    }else{
      if(heldQuery)await heldQuery
      assert.deepEqual(list.at(-1),{...last,page:'1'})
      const bulkReads=initialLength+1+(kind==='pending-filter'?1:0)
      assert.equal(list.length,bulkReads)
      if(kind==='session'||kind==='session-fail'){
        const done=nextList();await page.evaluate(()=>localStorage.setItem('token','another-fixture'))
        snapshot.release();await done;await settled()
        assert.equal(await rows.count(),0);assert.equal(await total.count(),0);assert.equal(await err.count(),0)
        assert.equal(list.length,bulkReads)
      }else if(kind==='stale'){
        await openChoice(sel.nth(1),'已读');const done=nextList();snapshot.release();await done;await settled()
        assert.equal(await rows.count(),13);assert.match(await total.innerText(),/13/)
      }else if(kind==='sse'||kind==='sse-burst'){
        const fresh=receipt(99);receipts.unshift(fresh)
        await page.evaluate(r=>window.fixtureStream.handlers.new(new MessageEvent('new',{data:JSON.stringify(r)})),fresh)
        const freshRead=page.waitForRequest(r=>pathis(r,'/api/notifications/my'));holdNext=kind==='sse-burst';snapshot.release();await freshRead
        if(kind==='sse-burst'){
          const another=receipt(100);receipts.unshift(another)
          await page.evaluate(r=>window.fixtureStream.handlers.new(new MessageEvent('new',{data:JSON.stringify(r)})),another)
          second.release();await err.waitFor();assert.equal(list.length,bulkReads+1)
          assert.equal(await rows.count(),2);const done=nextList();await err.getByRole('button',{name:'重试'}).click({noWaitAfter:true});await done
        }
        await rows.filter({hasText:'row 99'}).waitFor()
        await page.waitForFunction(()=>document.querySelector('.notification-list .pg-current')?.innerText==='1')
        assert.equal(await rows.count(),kind==='sse'?1:2);assert.match(await total.innerText(),kind==='sse'?/1/:/2/)
        assert.equal(list.length,bulkReads+(kind==='sse'?1:2))
      }else if(kind==='retry-session'){
        await err.waitFor();await page.evaluate(()=>localStorage.setItem('token','another-fixture'))
        await err.getByRole('button',{name:'重试'}).click({noWaitAfter:true});await err.waitFor({state:'hidden'});await settled()
        assert.equal(list.length,bulkReads);assert.equal(await rows.count(),0)
      }else if(kind==='retry'){
        await err.waitFor();assert.equal(await rows.count(),0);assert.equal(await total.count(),0)
        const n=counts.length;fail=false;const done=nextList()
        await err.getByRole('button',{name:'重试'}).click({noWaitAfter:true});await done;await settled()
        assert.deepEqual(list.at(-1),list.at(-2));assert.equal(list.length,bulkReads+1);assert.equal(counts.length,n)
        await center.locator('.empty-state').waitFor()
      }else if(['read','pending-filter'].includes(kind)){
        assert.equal(await rows.count(),13);assert.match(await total.innerText(),/13/)
      }else{
        assert.equal(await rows.count(),0);assert.equal(await total.count(),0)
        assert.equal(await center.locator('.pg-current').innerText(),'1')
      }
    }
    assert.deepEqual(errors,[]);assert.deepEqual(writes,['PUT /api/notifications/all/read'])
    console.log('PASS',mode,kind,JSON.stringify({initialRows,finalRows:await rows.count(),initialTotal,finalTotal:await total.count()?await total.innerText():null,listAfterClick:list.slice(initialLength),writes}))
  }finally{mutation.release();snapshot.release();second.release();await page.close()}
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--disable-gpu','--disable-software-rasterizer']})
 try{
  const cases=after?['unread','retry','stale','pending-filter','read','unfiltered','put-failure','business','malformed','invalid-count','duplicate','bell-duplicate','sse','sse-burst','session','session-fail','retry-session']:['unread','read','unfiltered','put-failure']
  for(const k of options.includes('--smoke')?['unread','retry']:options.length?options:cases)await check(b,k)
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
