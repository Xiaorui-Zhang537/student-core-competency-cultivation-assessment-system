// Read-only diagnostic for the compiled teacher Assignment page (after the keyword contract fix).
// node teacher-assignment-timing.cjs DIST; requires PLAYWRIGHT_MODULE and CHROMIUM_EXECUTABLE.
// Exercises the actual 300 ms debounce, actual Vue filter actions and SPA navigation, synthetic GETs only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const after=process.argv[3]==='after';assert(['before','after'].includes(process.argv[3]))
const dist=path.resolve(process.argv[2]),origin='http://127.0.0.1:39033'
;(async()=>{
const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
try{
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}}),calls=[],writes=[],errors=[]
 p.setDefaultTimeout(15000)
 await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none');window.EventSource=class{addEventListener(){}close(){}}})
 p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
 let release, sameFailCount=0, delayCourses=false,emptyCourses=false;const gates=new Map();const detailCalls=[]
 await p.route('**/*',r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname
  if(req.method()!=='GET'){writes.push(req.method()+' '+k);return r.abort()}if(u.origin!==origin)return r.abort()
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
  const ok=data=>r.fulfill({json:{code:200,data}}), fail=msg=>r.fulfill({status:503,json:{message:msg}})
  const course={id:51,teacherId:12,title:'Fixture course'}
  if(k==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Fixture Teacher'})
  if(k==='/api/courses'){const f=()=>ok({items:emptyCourses?[]:[course],total:emptyCourses?0:1,size:100,page:1,totalPages:1});if(delayCourses&&u.searchParams.get('size')==='100'){gates.set('mount',f);return}return f()}
  if(k==='/api/courses/51'){detailCalls.push(p.url());return ok(course)}
  if(k!=='/api/assignments')return ok(/unread.*count/i.test(k)?0:[])
  const q=Object.fromEntries(u.searchParams);calls.push({q,location:new URL(p.url()).pathname})
  if(q.keyword==='departed')return fail('Fixture queued read after leaving')
  if(q.keyword==='flying'){release=()=>fail('Fixture in-flight read after leaving');return}
  if(q.keyword==='current-fail'&&sameFailCount++===0)return fail('Fixture current assignment failure')
  const title=q.keyword==='current-fail'?'Retry recovered':q.keyword==='Orbit'?'Orbit assignment':'Fixture assignment'
  const row=label=>ok({items:[{id:1,title:label,courseId:51,status:q.status||'draft',dueDate:'2099-01-01'}],total:1,size:10,page:1,totalPages:1})
  if(q.keyword?.startsWith('held-')){gates.set(q.keyword,()=>row(q.keyword));return}
  if(q.keyword==='empty')return ok({items:[],total:0,size:10,page:1,totalPages:0})
  if(q.keyword==='default-fail')return fail('Fixture independent current failure')
  return row(title)
 })
 const main=p.locator('main'),search=main.locator('input.search-field'),help=p.getByRole('heading',{name:'Find answers first then use the right path'})
 const toast=text=>p.getByText(text,{exact:true}).first()
 const show=title=>main.getByRole('heading',{name:title,exact:true}).waitFor()
 const status=async label=>{await main.locator('button.ui-pill--select').nth(1).click();await p.locator('.ui-popover-menu').getByRole('button',{name:label,exact:true}).click()}
 const assignment='/teacher/assignments',helpPath='/teacher/help'
 await p.goto(origin+assignment,{waitUntil:'domcontentloaded'});await show('Fixture assignment')
 await p.getByRole('button',{name:'Me',exact:true}).click();await p.locator('a[href="/teacher/help"]').click();await help.waitFor()
 const listResponse=()=>p.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments'&&!new URL(r.url()).searchParams.has('keyword'))
 const mountResponse=()=>p.waitForResponse(r=>new URL(r.url()).pathname==='/api/courses'&&new URL(r.url()).searchParams.get('size')==='100')
 const back=async()=>{const done=listResponse();await p.goBack();await (await done).finished();await show('Fixture assignment')}
 // Warm Help's real route first, then navigate out during the actual native debounce period.
 await back()
 await p.evaluate(()=>{const el=document.querySelector('main input.search-field');el.value='departed';el.dispatchEvent(new Event('input',{bubbles:true}));history.forward()})
 await help.waitFor();if(after)await p.waitForTimeout(650);else await toast('Fixture queued read after leaving').waitFor()
 assert.equal(await toast('Fixture queued read after leaving').count()>0,!after)
 const queued=calls.filter(x=>x.q.keyword==='departed');assert.equal(queued.length,after?0:1);if(queued.length)assert.equal(queued[0].location,helpPath)
 console.log('PASS',process.argv[3],'queued GET on Help',JSON.stringify(queued))
 // A different failure already requested before leaving must not be confused with the delayed timer.
 await back();await search.fill('flying')
 for(let i=0;i<300&&!release;i++)await p.waitForTimeout(20)
 assert(release,'fixture did not observe in-flight GET')
 await p.goForward();await help.waitFor();await release();if(after)await p.waitForTimeout(250);else await toast('Fixture in-flight read after leaving').waitFor();assert.equal(await toast('Fixture in-flight read after leaving').count()>0,!after)
 const flying=calls.filter(x=>x.q.keyword==='flying');assert.equal(flying.length,1);assert.equal(flying[0].location,assignment)
 console.log('PASS',process.argv[3],'in-flight read after leave, toast visible:',!after,JSON.stringify(flying))
 // Start a new search, then select a status before its unchanged native debounce callback.
 await back()
 // Direct inspection of the real compiled Pinia store supplements (does not replace) the UI assertions.
 await p.evaluate(()=>{const app=document.querySelector('#app').__vue_app__;window.fixtureList=app.config.globalProperties.$pinia._s.get('assignment');if(!window.fixtureList)throw Error('missing real Assignment store')})
 const gate=async key=>{for(let i=0;i<320&&!gates.has(key);i++)await p.waitForTimeout(20);assert(gates.has(key),'no held response: '+key)}
 const titles=()=>p.evaluate(()=>window.fixtureList.assignments.map(a=>a.title))
 await search.fill('held-late');await gate('held-late')
 // Ensure a scoped list pending still blocks submission (without sending it).
 await p.getByRole('button',{name:'Create Assignment',exact:true}).first().click()
 const submit=p.locator('button[form="assignmentForm"]');assert(await submit.isDisabled())
 await p.locator('.modal-footer-glass').getByRole('button',{name:'Cancel',exact:true}).press('Enter')
 await p.goForward();await help.waitFor();await gates.get('held-late')();await p.waitForTimeout(250)
 await p.waitForFunction(()=>!window.fixtureList.listPending)
 assert.deepEqual(await titles(),after?['Fixture assignment']:['held-late'])
 console.log('PASS scope on successful read after exit',await titles())
 await back();await search.fill('held-gap');await gate('held-gap')
 const seen=()=>p.evaluate(()=>window.fixtureSeen.slice())
 await p.evaluate(()=>{window.fixtureSeen=[];window.fixtureList.$subscribe((m,s)=>window.fixtureSeen.push(...s.assignments.map(a=>a.title)),{flush:'sync',detached:true})})
 await search.fill('held-replacement');await gates.get('held-gap')()
 await gate('held-replacement');assert.equal((await seen()).includes('held-gap'),!after)
 assert(await p.evaluate(()=>window.fixtureList.listPending));await gates.get('held-replacement')();await show('held-replacement')
 console.log('PASS invalidate old response within native debounce gap and preserve current pending')
 // Another independent caller uses the original method with no view guard; same store instance.
 await search.fill('held-owned');await gate('held-owned');await p.goForward();await help.waitFor()
 await p.evaluate(()=>{window.fixtureIndependent=window.fixtureList.fetchAssignments({keyword:'held-independent'})})
 await gate('held-independent');await gates.get('held-owned')();await p.waitForTimeout(200)
 const active=await p.evaluate(()=>[window.fixtureList.listPending,window.fixtureList.loading]);assert.deepEqual(active,[true,after])
 await gates.get('held-independent')();await p.evaluate(()=>window.fixtureIndependent)
 assert.deepEqual(await titles(),['held-independent'])
 await p.evaluate(()=>window.fixtureList.fetchAssignments({keyword:'default-fail'}));await toast('Fixture independent current failure').waitFor()
 console.log('PASS original independent store caller retains state and error behavior; late global loading',active)
 // A pending course prerequisite should not launch a new detail read after leaving.
 const nd=detailCalls.length;delayCourses=true;await p.goBack();await gate('mount')
 await p.goForward();await help.waitFor();await gates.get('mount')();if(!after){for(let i=0;i<80&&detailCalls.length===nd;i++)await p.waitForTimeout(25)}else await p.waitForTimeout(350);delayCourses=false
 // Depending on the reused shared course state, baseline may or may not need a read.
 // Candidate must never launch a late course detail request; do not claim a baseline defect here.
 if(after)assert.equal(detailCalls.length,nd);for(const url of detailCalls.slice(nd))assert.equal(new URL(url).pathname,helpPath)
 console.log('PASS late mounted prerequisite detail reads',detailCalls.length-nd)
 await back();await search.fill('held-empty-remount');await gate('held-empty-remount');await p.goForward();await help.waitFor()
 emptyCourses=true;const emptyBoot=mountResponse();await p.goBack();await (await emptyBoot).finished()
 await p.waitForFunction(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('course')?.courses.length===0)
 if(after){await main.getByText('No assignments',{exact:true}).waitFor();assert.equal(await main.locator('h3.font-bold').count(),0)}
 else await main.getByText('Loading assignments...',{exact:true}).waitFor()
 const parked=await p.evaluate(()=>window.fixtureList.listPending);assert.equal(parked,!after)
 await gates.get('held-empty-remount')();await p.waitForTimeout(250)
 if(after){await main.getByText('No assignments',{exact:true}).waitFor();assert.deepEqual(await titles(),['Fixture assignment'])}else await show('held-empty-remount')
 console.log('PASS empty-course remount while departed GET still held; retired pending',!parked)
 emptyCourses=false;await p.goForward();await help.waitFor();await back();const n=calls.length
 await p.evaluate(async()=>{
  const input=document.querySelector('main input.search-field');input.value='Orbit';input.dispatchEvent(new Event('input',{bubbles:true}))
  await Promise.resolve();document.querySelectorAll('main button.ui-pill--select')[1].click()
  await Promise.resolve();await Promise.resolve()
  const opt=[...document.querySelectorAll('.ui-popover-menu button')].find(e=>e.innerText.trim()==='Published')
  if(!opt)throw Error('Published option not found');opt.click()
 })
 await show('Orbit assignment');await p.waitForTimeout(650)
 const duplicated=calls.slice(n);assert.equal(duplicated.length,after?1:2,JSON.stringify(duplicated));if(!after)assert.deepEqual(duplicated[0],duplicated[1])
 assert.deepEqual(duplicated[0],{q:{page:'1',size:'10',courseId:'51',keyword:'Orbit',status:'published'},location:assignment})
 console.log('PASS',process.argv[3],'combined filter request count',duplicated.length,JSON.stringify(duplicated))
 // Control: genuine current failure remains visible. Reselecting current status explicitly retries.
 await search.fill('current-fail');await toast('Fixture current assignment failure').waitFor();assert.equal(sameFailCount,1)
 await status('Published');await show('Retry recovered');assert.equal(sameFailCount,2)
 await search.fill('empty');await main.getByText('No assignments',{exact:true}).waitFor();assert.deepEqual(await titles(),[])
 const emptyCount=calls.filter(x=>x.q.keyword==='empty').length;await p.waitForTimeout(350);assert.equal(emptyCount,1)
 assert.equal(calls.filter(x=>x.q.keyword==='empty').length,1)
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
 console.log('PASS current failure and same-filter retry control',JSON.stringify({sameFailCount,writes,errors}));await p.close()
}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
