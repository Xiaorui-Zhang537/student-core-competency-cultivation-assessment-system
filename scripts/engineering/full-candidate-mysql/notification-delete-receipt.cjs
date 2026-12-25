// A real center row, confirmation dialog and toasts; all requests are intercepted.
const assert=require('node:assert/strict')
const path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const [dir,mode,...args]=process.argv.slice(2),dist=path.resolve(dir),origin='http://127.0.0.1:39363'
assert(['before','after'].includes(mode))
const after=mode==='after'
async function run(browser,kind){
 const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
 page.setDefaultTimeout(12000)
 let release;const gate=new Promise(r=>release=r),writes=[],errors=[],rows=['6','8'].map(id=>({id,title:'synthetic',content:'row '+id,type:'system',priority:'normal',isRead:false}))
 let counts=0,dialogs=0,lists=0
 const english=kind==='http'
 try{
  await page.addInitScript(lang=>{localStorage.setItem('token','fixture');localStorage.setItem('locale',lang);window.EventSource=class{addEventListener(){} close(){}}},english?'en-US':'zh-CN')
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>{assert.equal(d.type(),'confirm');dialogs++;return kind==='cancel'?d.dismiss():d.accept()})
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),p=url.pathname
   if(url.origin!==origin)return route.abort()
   const ok=data=>route.fulfill({json:{code:200,data}})
   if(r.method()!=='GET'){
    writes.push(r.method()+' '+p)
    assert.equal(writes.at(-1),'DELETE /api/notifications/6')
    const n=writes.length;await gate
    if(n===1){
     if(kind==='business'||kind==='session-refusal')return route.fulfill({json:{code:409,message:'refused'}})
     if(kind==='envelope')return route.fulfill({json:{code:409,data:null,message:'refused'}})
     if(kind==='http')return route.fulfill({status:503,json:{message:'unavailable'}})
    }
    if(rows[0]?.id==='6')rows.shift()
    return kind==='no-data'?route.fulfill({json:{code:200,message:'ok'}}):ok(null)
   }
   if(!p.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
    return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
   }
   if(p==='/api/users/profile')return ok({id:'12',role:'STUDENT',username:'Fixture'})
   if(p==='/api/notifications/my'){lists++;return ok({items:rows,page:1,size:20,total:rows.length,totalPages:1})}
   if(['/api/notifications/unread/count','/api/notifications/stats'].includes(p)){counts++;return ok({unreadCount:rows.length,totalCount:rows.length})}
   return ok({})
  })
  const center=page.locator('.notification-center'),items=center.locator('.notification-item')
  const button=id=>items.filter({hasText:'row '+id}).getByTitle('删除',{exact:true})
  const badge=page.locator('.notification-bell .glass-badge')
  const success=page.getByText(english?'Notification deleted':'通知已删除',{exact:true})
  const failure=page.getByText(english?'Failed to delete notification.':'删除通知失败。',{exact:true})
  const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  await page.goto(origin+'/student/notifications',{waitUntil:'networkidle'})
  await button('6').waitFor();await badge.filter({hasText:/^2$/}).waitFor()
  const initialCounts=counts,initialLists=lists
  if(kind==='cancel'){
   await button('6').click();await settle();assert.equal(dialogs,1);assert.equal(writes.length,0);assert.equal(await items.count(),2);assert.equal(counts,initialCounts)
  }else{
   const match=r=>r.method()==='DELETE',entered=page.waitForRequest(match),done=page.waitForEvent('requestfinished',match)
   await button('6').click();await entered
   if(kind==='duplicate'){
    assert.equal(await button('8').isEnabled(),true)
    assert.equal(await button('6').isDisabled(),after);const b=await button('6').boundingBox(),again=!after&&page.waitForRequest(match)
    await page.mouse.click(b.x+b.width/2,b.y+b.height/2);if(again)await again
   }
   if(kind.startsWith('session'))await page.evaluate(()=>localStorage.setItem('token','different-fixture'))
   release();await done
   if(kind.startsWith('session')&&after){
    await page.waitForFunction(()=>{const b=document.querySelector('.notification-item button[title="删除"]');return b&&!b.disabled})
    await settle();assert.equal(await items.count(),2);assert.equal(await badge.innerText(),'2')
    assert.equal(await success.count(),0);assert.equal(await failure.count(),0);assert.equal(counts,initialCounts)
   }else if(after&&['business','http','envelope'].includes(kind)){
    await failure.waitFor();assert.equal(await success.count(),0);assert.equal(await items.count(),2);assert.equal(await badge.innerText(),'2')
    assert.equal(counts,initialCounts);assert.equal(lists,initialLists);assert.equal(writes.length,1);assert(await button('6').isEnabled())
    await button('6').click();await success.waitFor();await button('6').waitFor({state:'detached'})
    assert.equal(writes.length,2);assert.equal(dialogs,2);assert.equal(counts-initialCounts,2)
   }else{
    await success.waitFor();await button('6').waitFor({state:'detached'})
    assert.equal(await items.count(),1);assert.equal(await badge.innerText(),'1')
    assert.equal(writes.length,kind==='duplicate'&&!after?2:1);assert.equal(dialogs,writes.length)
    if(!after&&kind==='no-data'){
     const total=await center.locator('.notification-list span.whitespace-nowrap').filter({hasText:/^共/}).innerText()
     assert.match(total,/2/);console.log('BASELINE confirmed removal: 1 row, unchanged total:',total)
    }
   }
  }
  assert.deepEqual(errors,[]);if(kind==='cancel'||kind.startsWith('session'))assert.equal(lists,initialLists)
  console.log('PASS',mode,kind,JSON.stringify({writes:writes.length,dialogs,countReads:counts-initialCounts}))
 }finally{release();await page.close()}
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--disable-gpu','--disable-software-rasterizer']})
 try{for(const k of args.includes('--smoke')?['business','duplicate']:args.length?args:after?['business','http','envelope','duplicate','cancel','no-data','session','session-refusal']:['business','duplicate','cancel','no-data'])await run(b,k)}
 finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
