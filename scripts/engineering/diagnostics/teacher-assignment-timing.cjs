// Read-only diagnostic for the compiled teacher Assignment page (after the keyword contract fix).
// node teacher-assignment-timing.cjs DIST; requires PLAYWRIGHT_MODULE and CHROMIUM_EXECUTABLE.
// Exercises the actual 300 ms debounce, actual Vue filter actions and SPA navigation, synthetic GETs only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),origin='http://127.0.0.1:39033'
;(async()=>{
const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
try{
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}}),calls=[],writes=[],errors=[]
 p.setDefaultTimeout(15000)
 await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
 p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
 let release, sameFailCount=0
 await p.route('**/*',r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname
  if(req.method()!=='GET'){writes.push(req.method()+' '+k);return r.abort()}if(u.origin!==origin)return r.abort()
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
  const ok=data=>r.fulfill({json:{code:200,data}}), fail=msg=>r.fulfill({status:503,json:{message:msg}})
  const course={id:51,teacherId:12,title:'Fixture course'}
  if(k==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Fixture Teacher'})
  if(k==='/api/courses')return ok({items:[course],total:1,size:100,page:1,totalPages:1})
  if(k==='/api/courses/51')return ok(course)
  if(k!=='/api/assignments')return ok(/unread.*count/i.test(k)?0:[])
  const q=Object.fromEntries(u.searchParams);calls.push({q,location:new URL(p.url()).pathname})
  if(q.keyword==='departed')return fail('Fixture queued read after leaving')
  if(q.keyword==='flying'){release=()=>fail('Fixture in-flight read after leaving');return}
  if(q.keyword==='current-fail'&&sameFailCount++===0)return fail('Fixture current assignment failure')
  const title=q.keyword==='current-fail'?'Retry recovered':q.keyword==='Orbit'?'Orbit assignment':'Fixture assignment'
  return ok({items:[{id:1,title,courseId:51,status:q.status||'draft',dueDate:'2099-01-01'}],total:1,size:10,page:1,totalPages:1})
 })
 const main=p.locator('main'),search=main.locator('input.search-field'),help=p.getByRole('heading',{name:'Find answers first then use the right path'})
 const toast=text=>p.getByText(text,{exact:true}).first()
 const show=title=>main.getByRole('heading',{name:title,exact:true}).waitFor()
 const status=async label=>{await main.locator('button.ui-pill--select').nth(1).click();await p.locator('.ui-popover-menu').getByRole('button',{name:label,exact:true}).click()}
 const assignment='/teacher/assignments',helpPath='/teacher/help'
 await p.goto(origin+assignment,{waitUntil:'domcontentloaded'});await show('Fixture assignment')
 await p.getByRole('button',{name:'Me',exact:true}).click();await p.locator('a[href="/teacher/help"]').click();await help.waitFor()
 const back=async()=>{await p.goBack();await show('Fixture assignment')}
 // Warm Help's real route first, then navigate out during the actual native debounce period.
 await back()
 await p.evaluate(()=>{const el=document.querySelector('main input.search-field');el.value='departed';el.dispatchEvent(new Event('input',{bubbles:true}));history.forward()})
 await help.waitFor();await toast('Fixture queued read after leaving').waitFor()
 const queued=calls.filter(x=>x.q.keyword==='departed');assert.equal(queued.length,1);assert.equal(queued[0].location,helpPath)
 console.log('PASS queued GET issued after leaving, error toast on Help',JSON.stringify(queued))
 // A different failure already requested before leaving must not be confused with the delayed timer.
 await back();await search.fill('flying')
 for(let i=0;i<300&&!release;i++)await p.waitForTimeout(20)
 assert(release,'fixture did not observe in-flight GET')
 await p.goForward();await help.waitFor();await release();await toast('Fixture in-flight read after leaving').waitFor()
 const flying=calls.filter(x=>x.q.keyword==='flying');assert.equal(flying.length,1);assert.equal(flying[0].location,assignment)
 console.log('PASS in-flight GET issued on Assignments, late failure visible on Help',JSON.stringify(flying))
 // Start a new search, then select a status before its unchanged native debounce callback.
 await back();const n=calls.length
 await p.evaluate(async()=>{
  const input=document.querySelector('main input.search-field');input.value='Orbit';input.dispatchEvent(new Event('input',{bubbles:true}))
  await new Promise(r=>setTimeout(r,0));document.querySelectorAll('main button.ui-pill--select')[1].click()
  await new Promise(r=>requestAnimationFrame(r))
  const opt=[...document.querySelectorAll('.ui-popover-menu button')].find(e=>e.innerText.trim()==='Published')
  if(!opt)throw Error('Published option not found');opt.click()
 })
 await show('Orbit assignment');await p.waitForTimeout(650)
 const duplicated=calls.slice(n);assert.equal(duplicated.length,2);assert.deepEqual(duplicated[0],duplicated[1])
 assert.deepEqual(duplicated[0],{q:{page:'1',size:'10',courseId:'51',keyword:'Orbit',status:'published'},location:assignment})
 console.log('PASS duplicate combined filter request',JSON.stringify(duplicated))
 // Control: genuine current failure remains visible. Reselecting current status explicitly retries.
 await search.fill('current-fail');await toast('Fixture current assignment failure').waitFor();assert.equal(sameFailCount,1)
 await status('Published');await show('Retry recovered');assert.equal(sameFailCount,2)
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
 console.log('PASS current failure and same-filter retry control',JSON.stringify({sameFailCount,writes,errors}));await p.close()
}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
