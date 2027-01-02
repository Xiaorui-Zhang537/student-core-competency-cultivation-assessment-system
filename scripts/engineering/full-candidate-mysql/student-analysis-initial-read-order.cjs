// node student-analysis-initial-read-order.cjs <dist> before|after [case ...]
// Production bundle and actual route, using only local synthetic XHR fixtures.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const [dir,mode,...only]=process.argv.slice(2),fixed=mode==='after',dist=path.resolve(dir),origin='http://127.0.0.1:39538'
assert(['before','after'].includes(mode))
const cases=['slowGrade','slowAssignment','switch','assignment503','grade503','leave','empty']
async function run(b,name){
 assert(cases.includes(name));const gradeHeld=['slowGrade','grade503','leave'].includes(name)
 let release;const gate=new Promise(r=>release=r),log=[],errors=[],count=k=>log.filter(v=>v===k).length
 const ctx=await b.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1360,height:900}}),p=await ctx.newPage()
 p.setDefaultTimeout(25000);p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(o=>{
  if(location.origin!==o)return
  localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US')
  window.EventSource=class{close(){}addEventListener(){}}
  window.__done=[];const send=XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send=function(...a){this.addEventListener('loadend',()=>{const key=this.getResponseHeader('X-Fixture-Key');if(key)setTimeout(()=>window.__done.push(key),0)},{once:true});return send.apply(this,a)}
 },origin)
 const done=k=>p.waitForFunction(k=>window.__done.includes(k),k,{polling:50})
 const until=async(f,msg)=>{const end=Date.now()+25000;while(!f()){assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,50))}}
 await p.routeWebSocket('**/*',ws=>ws.close())
 await p.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname,ins=k==='/api/ability/student/dimension-insights'
  if(u.origin!==origin||req.method()!==(ins?'POST':'GET')){errors.push(req.method()+' '+u.origin+k);return r.abort()}
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
  const ok=(data,key)=>r.fulfill({headers:key?{'X-Fixture-Key':key}:{},json:{code:200,data}})
  if(k==='/api/users/profile')return ok({id:12,role:'STUDENT',username:'Fixture'})
  if(k==='/api/students/my-courses/paged')return ok({items:name==='empty'?[]:[101,102].map(id=>({id,title:'Course '+id}))})
  if(k==='/api/students/analysis'){log.push('summary');return ok({kpi:{avgScore:86,completionRate:73,studyHours:17,activeDays:4}},'summary')}
  const size=u.searchParams.get('size'),id=String(ins?req.postDataJSON().courseId:u.searchParams.get('courseId'))
  const query=k.endsWith('/grades/student/12/page')?'grade'+size:k==='/api/assignments'?'assignments':k==='/api/ability/student/radar'?'radar':ins?'insights':k.endsWith('/report/latest-by-context')?'latest':null
  if(!query)return ok(/unread.*count/i.test(k)?0:[])
  if(ins)assert.deepEqual(req.postDataJSON(),{courseId:id,includeClassAvg:'both'})
  if(query==='assignments'||query.startsWith('grade')){assert.equal(u.searchParams.get('page'),'1');assert.equal(size,query==='grade500'?'500':'1000')}
  assert(['101','102'].includes(id));const key=query+':'+id;log.push(key)
  if(id==='101'&&query===(gradeHeld?'grade500':'assignments'))await gate
  if(name==='assignment503'&&query==='assignments'||name==='grade503'&&query==='grade500')return r.fulfill({status:503,headers:{'X-Fixture-Key':key},json:{code:503,message:'Fixture unavailable'}})
  const task=Number(id)+500
  const data=query.startsWith('grade')?{items:[{assignmentId:task,assignment:{title:'Work '+id},score:74,feedback:'Teacher feedback '+id,gradedAt:'2026-12-10'}]}:
   query==='assignments'?{items:[{id:task,title:'Work '+id}]}:query==='radar'?{dimensions:['Radar '+id],studentScores:[78],classAvgScores:[69]}:
   ins?{items:[{name:'Dimension '+id,analysis:'Analysis '+id,suggestion:'Fixture suggestion'}]}:
   name==='slowAssignment'?null:{courseId:Number(id),recommendations:'AI feedback '+id}
  return ok(data,key)
 })
 const kpis=p.locator('.perf-section--small').first().locator('.text-3xl')
 const values=async()=> (await kpis.allTextContents()).map(x=>x.trim())
 const actual=['86','73%','17','4']
 const foreground=async id=>{
  await done('summary');await done('radar:'+id);await done('insights:'+id);assert.deepEqual(await values(),actual)
  await p.locator('.collapse-title').getByText('Radar '+id,{exact:true}).first().waitFor({state:'attached'})
  await p.locator('.collapse-content').getByText('Analysis '+id,{exact:true}).waitFor({state:'attached'})
 }
 const feedback=async text=>{await p.locator('.perf-section--large').last().scrollIntoViewIfNeeded();await p.getByText(text,{exact:true}).waitFor({state:'attached'})}
 try{
  await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
  if(name==='empty'){await done('summary');assert.deepEqual(log,['summary']);assert.deepEqual(await values(),actual)}
  else{
   const held=(gradeHeld?'grade500':'assignments')+':101';await until(()=>count(held)===1,'initial gate')
   if(fixed)await foreground('101')
   else{await kpis.first().waitFor();assert.deepEqual(await values(),['0','0%','0','0']);for(const k of ['summary','radar:101','insights:101'])assert.equal(count(k),0,k)}
   assert.equal(count('grade1000:101'),0);assert.equal(count('latest:101'),0)
   if(gradeHeld)assert.equal(count('assignments:101'),0)
   if(name==='switch'){
    await p.locator('button.ui-pill--select').first().click()
    await p.locator('.ui-popover-menu').getByRole('button',{name:'Course 102',exact:true}).click()
    await done('latest:102');await p.locator('.collapse-content').getByText('Analysis 102',{exact:true}).waitFor({state:'attached'})
    assert.equal(count('radar:102'),1);assert.equal(count('insights:102'),1)
   }
   if(name==='leave'){await p.getByRole('button',{name:'My Courses',exact:true}).first().press('Enter');await p.waitForURL('**/student/courses')}
   release();await done(held)
   if(name==='leave'){assert.equal(count('summary'),fixed?1:0);for(const k of ['assignments','grade1000','latest'])assert.equal(count(k+':101'),0,k)}
   else if(name==='switch'){
    if(!fixed)await until(()=>count('radar:102')===2&&count('insights:102')===2,'baseline duplicate reads')
    await done('summary');await feedback('AI feedback 102')
    assert.equal(count('radar:102'),fixed?1:2);assert.equal(count('insights:102'),fixed?1:2)
    for(const k of ['grade500','assignments','grade1000','latest'])assert.equal(count(k+':102'),1,k)
    assert.equal(count('grade1000:101'),0);assert.equal(count('latest:101'),0)
   }else{
    await foreground('101');await done('latest:101')
    await feedback((name==='slowAssignment'?'Teacher feedback ':'AI feedback ')+'101')
    for(const k of ['grade500','assignments','radar','insights','grade1000','latest'])assert.equal(count(k+':101'),name==='grade503'&&k==='assignments'?0:1,k)
    assert.equal(count('summary'),1)
    if(name!=='grade503')assert(log.indexOf('assignments:101')>log.indexOf('grade500:101'))
    assert(log.indexOf('grade1000:101')>log.indexOf('grade500:101'));assert(log.indexOf('grade1000:101')>log.indexOf('assignments:101'))
    assert(log.indexOf('latest:101')>log.indexOf('grade1000:101'))
   }
  }
  assert.deepEqual(errors,[]);console.log(JSON.stringify({mode,name,log}))
 }catch(e){console.error(JSON.stringify({mode,name,log,errors}));throw e}finally{release();await ctx.close()}
}
;(async()=>{const bin=process.env.CHROMIUM_EXECUTABLE?null:(await import('@sparticuz/chromium')).default
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||await bin.executablePath(),args:bin?.args||['--no-sandbox','--disable-dev-shm-usage']})
 try{for(const n of only.length?only:cases)await run(b,n)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
