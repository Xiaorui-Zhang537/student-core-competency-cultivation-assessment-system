// Public Help forms, confirmation versus independent list read, synthetic loopback requests only.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const [bundle,mode]=process.argv.slice(2),after=mode==='after',dist=path.resolve(bundle),origin='http://127.0.0.1:49196'
assert(['before','after'].includes(mode))
const fixture=(id,title)=>({id,title,status:'open',channel:'support',ticketType:'technical',priority:'medium',createdAt:'2026-06-01T10:00:00'})
const existing=fixture(31,'Existing fixture'),created=fixture(32,'Fixture title')
const message={id:14,senderSide:'user',content:'Fixture reply'}
const marker='Could not refresh your tickets. Select Retry to reload the list.'
const gate=()=>{let release;const promise=new Promise(r=>release=r);return{release,promise}}
async function run(browser,kind,scenario,role){
 const page=await browser.newPage({viewport:{width:1350,height:920},reducedMotion:'reduce',serviceWorkers:'block'})
 page.setDefaultTimeout(45000);page.setDefaultNavigationTimeout(120000)
 const support=page.locator('#support'),create=support.locator('form').first(),reply=support.locator('form').nth(1)
 const form=kind==='create'?create:reply,listButton=()=>support.getByRole('button',{name:'Latest',exact:true}),retry=()=>support.getByRole('button',{name:'Retry',exact:true})
 const title=() => create.getByPlaceholder('Briefly describe your issue'), body=() => kind==='create'?create.locator('textarea'):reply.locator('textarea')
 // Toasts expire after five seconds: retain only titles actually rendered in the DOM.
 const toast=title=>({waitFor:()=>page.waitForFunction(t=>window.toastTitles.includes(t),title),count:()=>page.evaluate(t=>window.toastTitles.includes(t)?1:0,title)})
 const success=toast(kind==='create'?'Ticket submitted':'Sent'),failure=toast('Submission failed'),alert=support.getByRole('alert').filter({hasText:marker})
 const counts={lists:0,details:0},writes=[],blocked=[],faults=[],held=gate()
 const press=async b=>{await b.waitFor({state:'visible'});assert.ok(await b.isEnabled());await b.evaluate(el=>el.click())}
 const send=()=>press(form.locator('button[type="submit"]'))
 const finish=async(n,m)=>{await page.waitForFunction(([n,m])=>window.ticketReads.filter(x=>x.method==='GET'&&x.path==='/api/help/tickets'&&x.done).length>=n&&window.ticketReads.filter(x=>x.method==='POST'&&x.done).length>=m,[n,m]);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))}
 try{
  await page.addInitScript(()=>{
   localStorage.setItem('token','fixture-only');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}
   window.toastTitles=[]
   new MutationObserver(()=>{for(const el of document.querySelectorAll('.toast-card p.font-semibold')){const text=el.textContent.trim();if(!window.toastTitles.includes(text))window.toastTitles.push(text)}}).observe(document,{childList:true,subtree:true,characterData:true})
   window.ticketReads=[];const orig=XMLHttpRequest.prototype.open
   XMLHttpRequest.prototype.open=function(method,url,...rest){
    const path=new URL(url,location.href).pathname
    if(path.startsWith('/api/help/tickets')){const r={method:method.toUpperCase(),path,done:false};window.ticketReads.push(r);this.addEventListener('loadend',()=>r.done=true,{once:true})}
    return orig.call(this,method,url,...rest)
   }
  })
  page.on('pageerror',e=>faults.push(e.message));await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',async rt=>{
   const req=rt.request(),u=new URL(req.url()),p=u.pathname,ok=data=>rt.fulfill({json:{code:200,data}}),bad=()=>rt.fulfill({status:503,json:{code:503,message:'Synthetic unavailable'}})
   if(u.origin!==origin){blocked.push(u.origin);return rt.abort()}
   if(req.method()!=='GET'){
    if(req.method()!=='POST'||p!==(kind==='create'?'/api/help/tickets':'/api/help/tickets/31/reply')){blocked.push(req.method()+' '+p);return rt.abort()}
    writes.push(req.postDataJSON())
    return scenario==='write fails'&&writes.length===1?bad():ok(kind==='create'?created:{ticket:existing,messages:[message]})
   }
   if(!p.startsWith('/api/')){const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html');return file.startsWith(dist+path.sep)?rt.fulfill({path:file}):rt.abort()}
   if(p==='/api/users/profile')return ok({id:48,role,username:'Fixture'})
   if(p==='/api/help/tickets'){
    const n=++counts.lists
    if(n===1&&scenario==='initial failure')return bad()
    if(n===2&&scenario==='out of order'){await held.promise;if(page.isClosed())return;return bad()}
    if((n===2||n===3&&scenario==='retry twice')&&['refresh fails','retry twice'].includes(scenario))return bad()
    return ok(kind==='create'&&writes.length?[created,existing]:[existing])
   }
   if(p==='/api/help/tickets/31'){counts.details++;return ok({ticket:existing,messages:[]})}
   return ok(p.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(p)?0:[])
  })
  await page.goto(origin+'/'+role.toLowerCase()+'/help?section=support',{waitUntil:'domcontentloaded'});await support.waitFor();await finish(1,0)
  if(scenario==='initial failure'){
   if(after){await alert.waitFor();await press(retry())}else{assert.equal(await alert.count(),0);await press(listButton())}
   await finish(2,0);await support.getByText('Existing fixture',{exact:true}).waitFor();assert.equal(await alert.count(),0)
  }else{
   if(kind==='create'){
    await press(create.getByRole('button',{name:'Select an issue type',exact:true}))
    await press(page.getByRole('button',{name:'Technical',exact:true}))
    await title().fill('Fixture title');await body().fill('Fixture content')
   }else{await press(support.getByRole('button',{name:'Open',exact:true}));await body().fill('Fixture reply')}
   await send()
   if(scenario==='write fails'){
    await finish(1,1);await failure.waitFor();assert.equal(await success.count(),0);assert.equal(await alert.count(),0)
    assert.equal(await body().inputValue(),kind==='create'?'Fixture content':'Fixture reply');assert.equal(counts.lists,1)
    await send();await finish(2,2);await success.waitFor()
   }else if(scenario==='out of order'){
    await success.waitFor();await page.waitForFunction(()=>window.ticketReads.filter(x=>x.method==='GET'&&x.path==='/api/help/tickets').length===2)
    await press(listButton());await finish(2,1);held.release();await finish(3,1);assert.equal(await alert.count(),0);assert.equal(await failure.count(),0)
   }else{await finish(2,1);await success.waitFor()}
   assert.equal(await body().inputValue(),'')
   if(kind==='create')assert.equal(await title().inputValue(),'')
   await support.getByText(kind==='create'?'Fixture title':'Fixture reply',{exact:true}).waitFor()
   if(['refresh fails','retry twice'].includes(scenario)){
    if(after){await alert.waitFor();await page.waitForTimeout(350);assert.equal(await failure.count(),0);await press(retry())}
    else{await failure.waitFor();assert.equal(await alert.count(),0);await press(listButton())}
    await finish(3,1)
    if(scenario==='retry twice'){
     if(after){await alert.waitFor();await press(retry())}else await press(listButton())
     await finish(4,1)
    }
    assert.equal(await alert.count(),0);await listButton().waitFor()
   }else if(scenario==='all OK'){assert.equal(await failure.count(),0);assert.equal(await alert.count(),0)}
  }
  const n=scenario==='initial failure'?0:scenario==='write fails'?2:1
  assert.equal(writes.length,n);for(const payload of writes)assert.deepEqual(payload,kind==='create'?{title:'Fixture title',content:'Fixture content',channel:'support',ticketType:'technical',priority:'medium'}:{content:'Fixture reply'})
  assert.equal(counts.lists,scenario==='retry twice'?4:['refresh fails','out of order'].includes(scenario)?3:2)
  assert.equal(counts.details,kind==='reply'?1:0);assert.deepEqual(blocked,[]);if(after||scenario!=='retry twice')assert.deepEqual(faults,[])
  console.log(JSON.stringify({mode,kind,scenario,role,...counts,posts:writes.length,uncaught:faults.length}))
 }finally{held.release();await page.close()}
}
;(async()=>{
 const exe=process.env.CHROMIUM_EXECUTABLE,binary=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,args:binary?.args,executablePath:exe||await binary.executablePath()})
 try{for(const [kind,scenario,role]of[['create','refresh fails','STUDENT'],['reply','refresh fails','TEACHER'],['create','all OK','ADMIN'],['reply','all OK','STUDENT'],['create','write fails','TEACHER'],['reply','write fails','ADMIN'],['reply','out of order','STUDENT'],['create','initial failure','TEACHER'],['create','retry twice','STUDENT']])if(!process.env.ONLY_CASE||new RegExp(process.env.ONLY_CASE).test(kind+' '+scenario))await run(b,kind,scenario,role)}
 finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
