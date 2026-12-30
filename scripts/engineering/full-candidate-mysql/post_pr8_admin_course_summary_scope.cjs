// Real admin course page: asynchronous initial KPI reads and report panel count precedence.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39895'
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
 const seen=gate(),release=gate(),done=gate(),requests=[],writes=[],errors=[]
 let listReads=0
 try{
  p.setDefaultTimeout(18000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'){writes.push(req.method()+k);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   requests.push(k+u.search)
   const ok=data=>r.fulfill({json:{code:200,data}})
   const hold=async data=>{seen.resolve();await release.promise;await ok(data);done.resolve()}
   if(k==='/api/users/profile')return ok({id:14,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'},activeEnrollments:0})
   if(k==='/api/lessons/course/51/page'){
    const data={items:[{id:1}],total:6,totalPages:6}
    return scenario==='slow-lesson'?hold(data):ok(data)}
   if(k==='/api/teachers/analytics/course/51'){
    const data={totalStudents:3,totalAssignments:7}
    return scenario==='slow-analytics'?hold(data):ok(data)}
   if(k==='/api/teachers/analytics/course/51/students')return ok({items:[],total:0,totalPages:1})
   if(k==='/api/admin/ability-reports'){
    if(u.searchParams.get('size')==='1')return scenario.startsWith('late-report')?hold({items:[],total:4}):scenario==='report-error'?r.fulfill({status:503,json:{message:'fixture unavailable'}}):ok({items:[],total:4})
    listReads++;const total=scenario==='late-report-zero'?0:9
    return ok({items:Array.from({length:total},(_,i)=>({id:100+i,studentId:200+i,studentName:'Fixture '+i,title:'Report '+i,assignmentId:33,overallScore:81,createdAt:'2026-01-01'})),total,totalPages:1})
   }
   if(k==='/api/assignments')return ok({items:[],total:0,totalPages:1})
   if(k.includes('/admin/courses'))return ok({items:[],total:0,totalPages:1})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),tab=label=>main.locator('button[aria-pressed]').filter({has:p.getByText(label,{exact:true})})
  const val=async label=>(await tab(label).locator('.text-3xl').innerText()).trim()
  const wait=async f=>{for(let i=0;i<400;i++){if(await f())return;await p.waitForTimeout(25)}throw Error('wait did not settle '+scenario)}
  const ready=async()=>{await tab('报告').waitFor();await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))}
  const requireVals=async (g,r)=>{await wait(async()=>await val('成绩')===g&&await val('报告')===r)}
  await p.goto(origin+'/admin/courses/51',{waitUntil:'domcontentloaded'});await ready()
  if(scenario==='report-error'){await requireVals('7','--')}
  else{
   await seen.promise
   if(scenario.startsWith('slow-')){
    // Both independent requests have been issued while the third response is held.
    await wait(()=>requests.some(r=>r.startsWith('/api/admin/ability-reports?'))&&requests.includes('/api/teachers/analytics/course/51'))
    if(after)await requireVals(scenario==='slow-analytics'?'--':'7','4')
    else {await p.waitForTimeout(150);assert.equal(await val('报告'),'--');assert.equal(await val('成绩'),'--')}
    console.log('HELD',mode,scenario,JSON.stringify({grade:await val('成绩'),report:await val('报告')}))
    release.resolve();await done.promise;await requireVals('7','4')
   }else{
    await tab('报告').click();await wait(()=>listReads===1);await main.getByRole('table').waitFor()
    const selected=scenario==='late-report-zero'?'--':'9'
    await wait(async()=>await val('报告')===selected)
    release.resolve();await done.promise;await p.waitForLoadState('networkidle')
    await wait(async()=>await val('报告')===(after?selected:'4'))
    console.log('REPORT',mode,scenario,'after-late-summary',await val('报告'))
   }
  }
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  assert.equal(requests.filter(r=>r.startsWith('/api/admin/ability-reports?')&&new URL(origin+r).searchParams.get('size')==='1').length,1)
  assert.equal(requests.filter(r=>r.startsWith('/api/lessons/course/51/page?')).length,1)
  assert.equal(requests.filter(r=>r==='/api/teachers/analytics/course/51').length,1)
  console.log('PASS',mode,scenario,{listReads})
 }catch(e){console.error(scenario,requests);throw e}
 finally{release.resolve();await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const s of ['slow-lesson','slow-analytics','late-report-positive','late-report-zero','report-error'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
