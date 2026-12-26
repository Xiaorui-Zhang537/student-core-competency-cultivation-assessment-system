// node initial-handoff.cjs <compiled-dist> before|fixed [scenario ...]
// Intercepts all requests. No external network, accounts or student records.
const assert=require('node:assert/strict'),path=require('node:path'),{chromium}=require('playwright')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],fixed=mode==='fixed'
assert.ok(['before','fixed'].includes(mode))
const origin='http://127.0.0.1:39027'
const tests=['stable','switch','return','aggregateSwitch','heldAssignment','obsolete503','failedActive','unmount','unmountAggregate','unmountTrend']
async function main(){
 const bin=(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,executablePath:await bin.executablePath(),args:bin.args})
 try{for(const test of process.argv.slice(4).length?process.argv.slice(4):tests){
  assert.ok(tests.includes(test))
  const ctx=await b.newContext({reducedMotion:'reduce',serviceWorkers:'block',viewport:{width:1280,height:800}})
  const p=await ctx.newPage();p.setDefaultTimeout(18000)
  const calls=[],errors=[],foreign=[];let unlock,entered,isHeld=false,retrying=false
  const held=new Promise(r=>unlock=r),started=new Promise(r=>entered=r)
  const deferred=test==='aggregateSwitch'?'insights101':test==='unmountAggregate'?'summary':test==='heldAssignment'?'101:A1000':test==='unmountTrend'?'101:G1000':'101:G500'
  const n=k=>calls.filter(c=>c===k).length
  async function visit(key){calls.push(key);if(!isHeld&&key===deferred){isHeld=true;entered();await held}}
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('token','fixture-only');localStorage.setItem('locale','zh-CN');window.EventSource=class{close(){} addEventListener(){}};window.__themeAdds=0;const add=window.addEventListener;window.addEventListener=function(k,...a){if(k==='theme:changed')window.__themeAdds++;return add.call(this,k,...a)}},origin)
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),q=u.searchParams,key=u.pathname
   if(u.origin!==origin){foreign.push(u.origin);return route.abort()}
   if(!key.startsWith('/api/')){const f=path.resolve(dist,path.extname(key)?'.'+key:'index.html');return f.startsWith(dist+path.sep)?route.fulfill({path:f}):route.abort()}
   if(req.method()!=='GET'&&!(req.method()==='POST'&&key==='/api/ability/student/dimension-insights')){errors.push(req.method()+':'+key);return route.abort()}
   const ok=data=>route.fulfill({json:{code:200,data}}),fail=()=>route.fulfill({status:503,json:{message:'synthetic failure'}})
   if(key==='/api/users/profile')return ok({id:'12',username:'StudentFixture',role:'STUDENT'})
   if(key==='/api/students/my-courses/paged')return ok({items:[{id:101,title:'Class Alpha'},{id:102,title:'Class Beta'}],total:2})
   const course=q.get('courseId')
   if(key==='/api/grades/student/12/page'){
    const size=q.get('size');assert.ok(['101','102'].includes(course));assert.ok(['500','1000'].includes(size));await visit(course+':G'+size)
    if(test==='obsolete503'&&course==='101'&&size==='500')return fail()
    if(test==='failedActive'&&course==='102'&&size==='500'&&!retrying)return fail()
    return ok({items:[{assignmentId:Number(course),score:course==='101'?73:82,status:'published',isPublished:true,gradedAt:'2026-01-01',feedback:'Teacher feedback '+course}]})
   }
   if(key==='/api/assignments'){await visit(course+':A'+q.get('size'));return ok({items:[{id:Number(course),title:'Assignment '+course}]})}
   if(key==='/api/ability/student/dimension-insights' && test==='aggregateSwitch'){await visit('insights'+String(req.postDataJSON().courseId));return ok([])}
   if(key==='/api/students/analysis'){await visit('summary');return ok({})}
   return ok(/unread.*count/.test(key)?0:[])
  })
  try{
   await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
   const until=async(f,msg)=>{for(let i=0;i<800&&!f();i++)await p.waitForTimeout(20);assert.ok(f(),msg+' '+calls)}
   const frames=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))))
   const choose=async(id)=>{await p.locator('button.ui-pill--select').first().click();await p.locator('.ui-popover-menu').getByRole('button',{name:id==='101'?'Class Alpha':'Class Beta',exact:true}).click()}
   const section=p.locator('.perf-section--large').last(),box=section.locator('.divide-y').first()
   async function rows(id){await section.scrollIntoViewIfNeeded();await box.waitFor();if(id){const item=box.getByRole('button',{name:new RegExp('Assignment '+id)});await item.waitFor();assert.ok((await item.innerText()).includes(id==='101'?'73':'82'));assert.equal(await box.getByRole('button').count(),1);await p.getByText('Teacher feedback '+id,{exact:true}).waitFor()}else{await box.getByText(/暂无|没有/).first().waitFor();assert.equal(await box.getByRole('button').count(),0)}}
   await until(()=>isHeld,'first deferred '+deferred)
   if(test.startsWith('unmount')){
    await p.getByRole('button',{name:'我的课程',exact:true}).click();await p.waitForURL('**/student/courses');await frames()
    const previousAdds=await p.evaluate(()=>window.__themeAdds)
    unlock()
    if(!fixed && test!=='unmountTrend')await until(()=>n('101:G1000')===1,'old trend after leaving')
    await frames();const added=(await p.evaluate(()=>window.__themeAdds))-previousAdds;assert.equal(added,fixed?0:1)
    assert.equal(n('summary'),fixed&&deferred==='101:G500'?0:1);assert.equal(n('101:G1000'),fixed&&deferred!=='101:G1000'?0:1)
   }else if(test==='stable'){unlock();await until(()=>n('101:G1000')===1,'normal trend');await rows('101');assert.equal(n('101:G500'),1);assert.equal(n('101:A1000'),1)}
   else{
    const again=test==='return'
    await choose('102');if(fixed)await until(()=>n('102:G1000')===1,'beta trend while initial request still pending')
    if(again){await choose('101');if(fixed)await until(()=>n('101:G1000')===1,'return trend before old response')}
    unlock();await until(()=>n((again?'101':'102')+':G1000')===1,'current trend')
    await until(()=>n('summary')===1,'aggregate');await frames()
    const want=fixed&&test!=='failedActive'?(again?'101':'102'):test==='aggregateSwitch'&&!fixed?'101':null
    if(want==='101'&&!fixed&&test==='aggregateSwitch'){await section.scrollIntoViewIfNeeded();await box.waitFor();await box.getByRole('button',{name:/Assignment 101/}).waitFor()}else await rows(want)
    assert.equal(n('102:G500'),fixed?1:0);assert.equal(n('102:A1000'),fixed&&test!=='failedActive'?1:0)
    if(test==='failedActive'){retrying=true;await choose('101');await until(()=>n('101:G1000')===1,'retry alpha');await choose('102');await until(()=>n('102:G1000')===2,'retry beta');await rows('102')}
    if(again){assert.equal(n('101:G500'),fixed?2:1);assert.equal(n('101:A1000'),fixed?1:0)}
    else if(test!=='failedActive')assert.equal(n('101:G1000'),0)
   }
   assert.deepEqual(errors,[]);console.log('PASS',mode,test,JSON.stringify(calls))
  }finally{unlock();await ctx.close()}
 }}finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
