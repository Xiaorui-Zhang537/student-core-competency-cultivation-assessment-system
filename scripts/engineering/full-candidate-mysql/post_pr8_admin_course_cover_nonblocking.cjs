// Real compiled course route and ordinary read-only navigation; all calls synthetic.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39893'
const image=w=>({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="12"/>'})
const gate=()=>{let release;const promise=new Promise(r=>release=r);return {promise,release}}
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
 const seen=gate(),release=gate(),done=gate(),errors=[],writes=[],reads=[]
 let meta=0,exports=0,previews=0,roster=0
 try{
  p.setDefaultTimeout(16000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}
   const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL),live=new Set();let made=0,freed=0
   URL.createObjectURL=b=>{const u=create(b);if(b.type==='image/svg+xml'){made++;live.add(u)}return u}
   URL.revokeObjectURL=u=>{if(live.delete(u))freed++;return revoke(u)}
   window.coverStats=()=>[made,freed,live.size]})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'){writes.push(req.method()+k);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   reads.push(k);const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:14,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51'){meta++;return ok({course:{id:51,title:'Fixture course',description:'Course overview marker',coverImage:meta===1?'file42':'file43'},activeEnrollments:0})}
   if(k==='/api/files/file42/preview'&&req.resourceType()!=='image'){
    previews++;seen.release();await release.promise;await r.fulfill(scenario==='fallback'?{status:404,body:''}:image(16));done.release();return}
   if(k==='/api/files/file42/preview')return r.fulfill(image(16))
   if(k==='/api/files/file43/preview'){previews++;return r.fulfill(image(22))}
   if(k==='/api/admin/exports/course-data.zip'){exports++;return r.fulfill({status:503,body:'synthetic export unavailable'})}
   if(k==='/api/teachers/analytics/course/51/students'){roster++;return ok({items:[],total:0,totalPages:1})}
   if(k==='/api/teachers/analytics/course/51')return ok({totalStudents:0,totalAssignments:0})
   if(k.includes('ability-reports')||k.includes('/admin/courses')||k.includes('lesson-notes'))return ok({items:[],total:0,totalPages:1})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),intro=main.getByText('Course overview marker',{exact:true}),exportButton=main.getByRole('button',{name:'导出课程ZIP',exact:true})
  const wait=async f=>{for(let i=0;i<400;i++){if(await f())return;await p.waitForTimeout(25)}throw Error('wait did not settle '+scenario)}
  const decoded=w=>wait(()=>main.locator('img[alt="Fixture course"]').evaluateAll((es,width)=>es.some(e=>e.naturalWidth===width),w))
  const stats=()=>p.evaluate(()=>window.coverStats())
  const frame=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const leave=async()=>{await main.getByRole('button',{name:'返回',exact:true}).click();await p.waitForURL(u=>u.pathname==='/admin/courses');await frame()}
  await p.goto(origin+'/admin/courses/51',{waitUntil:'domcontentloaded'});await seen.promise;await frame()
  if(after){await intro.waitFor();await wait(()=>roster===1);assert.equal(await main.locator('img[alt="Fixture course"]').count(),0);assert.equal(await exportButton.isEnabled(),true)}
  else{assert.equal(await intro.count(),0);assert.equal(roster,0);assert.equal(await exportButton.isEnabled(),false)}
  console.log('PREVIEW HELD',mode,scenario,JSON.stringify({overview:await intro.count(),roster}))
  if(scenario==='leave'){
   await leave();release.release();await done.promise;await frame();assert.deepEqual(await stats(),[0,0,0])
  }else if(scenario==='retry-race'){
   if(!after){release.release();await done.promise;await decoded(16)}
   await exportButton.click();const alert=main.getByRole('alert');await alert.waitFor()
   await alert.getByRole('button',{name:'重试',exact:true}).click();await decoded(22);assert.equal(meta,2)
   release.release();await done.promise;await frame();await decoded(22)
   assert.deepEqual(await stats(),after?[1,0,1]:[2,1,1]);assert.equal(exports,1)
   await leave();assert.deepEqual(await stats(),after?[1,1,0]:[2,2,0])
  }else{
   release.release();await done.promise;await decoded(16);await intro.waitFor();await wait(()=>roster===1)
   assert.deepEqual(await stats(),scenario==='fallback'?[0,0,0]:[1,0,1]);await leave()
   assert.deepEqual(await stats(),scenario==='fallback'?[0,0,0]:[1,1,0])
  }
  assert.equal(meta,scenario==='retry-race'?2:1);assert.equal(previews,scenario==='retry-race'?2:1)
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS',mode,scenario,JSON.stringify({meta,previews,roster,exports,urls:await stats()}))
 }finally{release.release();await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const s of ['success','fallback','leave','retry-race'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
