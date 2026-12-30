// Admin course count badges, synthetic pagination only. Verify valid zero vs unknown.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39907', gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const rows=[{id:17,title:'Lesson one'},{id:18,title:'Lesson two'}],pageOf=items=>({items,total:items.length,page:1,totalPages:1})
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
 const seen=gate(),release=gate(),done=gate(),errors=[],writes=[]
 let paged=0,full=0,reportSummary=0,reportList=0
 try{
  p.setDefaultTimeout(16000)
  await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'){writes.push(req.method()+k);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'},activeEnrollments:0})
   if(k==='/api/lessons/course/51/page'){
    paged++
    if(scenario==='zero-content'){seen.resolve();await release.promise;await ok({items:[rows[0]],total:5});done.resolve();return}
    if(scenario==='zero')return ok({items:[],total:'0'})
    if(scenario==='positive-string')return ok({items:[rows[0]],total:'2'})
    if(scenario==='unknown')return ok({items:[],total:' '})
    if(scenario==='contradictory')return ok({items:[rows[0]],total:0})
    return ok({items:[rows[0]],total:2})
   }
   if(k==='/api/lessons/course/51'){
    full++;return ok(scenario==='unknown'?null:['zero','zero-content'].includes(scenario)?[]:rows)
   }
   if(k==='/api/admin/ability-reports'){
    if(u.searchParams.get('size')==='1'){
     reportSummary++;return ok({items:[],total:['zero','zero-content'].includes(scenario)?'0':scenario==='unknown'?' ':scenario==='report-malformed'?5:4})
    }
    reportList++;return ok({items:[],total:reportList===1&&scenario==='report-malformed'?' ':'0',totalPages:1})
   }
   if(k==='/api/chapters/course/51')return ok([])
   if(k==='/api/assignments')return ok(pageOf([]))
   if(k==='/api/teachers/analytics/course/51')return ok({totalStudents:0,totalAssignments:0})
   if(k.includes('/students')||k.includes('/admin/courses'))return ok(pageOf([]))
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),tab=name=>main.locator('button[aria-pressed]').filter({has:p.getByText(name,{exact:true})})
  const val=async name=>(await tab(name).locator('.text-3xl').innerText()).trim()
  const wait=async f=>{for(let i=0;i<500;i++){if(await f())return;await p.waitForTimeout(20)}throw Error('not settled '+scenario)}
  const values=async(a,b)=>wait(async()=>await val('Content')===a&&await val('Reports')===b)
  await p.goto(origin+'/admin/courses/51'+(scenario==='zero-content'?'?tab=content':''),{waitUntil:'domcontentloaded'})
  await tab('Content').waitFor()
  if(scenario==='zero-content'){
   await seen.promise;await main.locator('aside').waitFor();await wait(()=>full===1&&reportSummary===1)
   await values(after?'0':'--',after?'0':'--')
   release.resolve();await done.promise;await p.waitForLoadState('networkidle');await values(after?'0':'--',after?'0':'--')
  }else if(scenario==='report-malformed'){
   await values('2','5');await tab('Reports').click();await wait(()=>reportList===1)
   const alert=main.getByRole('alert')
   if(after){await alert.waitFor();await values('2','5');await alert.getByRole('button',{name:'Retry',exact:true}).click();await values('2','0');await alert.waitFor({state:'detached'})}
   else {await main.getByRole('table').waitFor();await values('2','--');assert.equal(await alert.count(),0);await tab('Students').click();await tab('Reports').click();await wait(()=>reportList===2);await main.getByRole('table').waitFor();await values('2','--')}
   assert.equal(reportList,2)
  }else{
   const expected=scenario==='zero'?(after?['0','0']:['--','--']):scenario==='unknown'?['--','--']:scenario==='contradictory'?(after?['2','4']:['--','4']):['2','4']
   await values(...expected);await p.waitForLoadState('networkidle')
   const expectedFull=scenario==='unknown'?1:scenario==='contradictory'?(after?1:0):['zero','positive-string'].includes(scenario)?(after?0:1):0
   assert.equal(full,expectedFull)
  }
  assert.equal(paged,1);assert.equal(reportSummary,1);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS',mode,scenario,JSON.stringify({paged,full,reportSummary,reportList,content:await val('Content'),reports:await val('Reports')}))
 }catch(e){console.error(scenario,{paged,full,reportSummary,reportList});throw e}
 finally{release.resolve();await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const s of ['zero','positive-string','numeric','unknown','contradictory','zero-content','report-malformed'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
