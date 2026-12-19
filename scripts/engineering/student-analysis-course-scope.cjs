// node scope.cjs <dist> before|guarded — loopback synthetic, no live network.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require('playwright')
const dist=path.resolve(process.argv[2]), guarded=process.argv[3]==='guarded'
assert.ok(['before','guarded'].includes(process.argv[3]))
const origin='http://127.0.0.1:39027'
async function main(){
 const bin=(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,executablePath:await bin.executablePath(),args:bin.args})
 try{
  for(const action of ['switched','reentered','left','heldAssignment','grade503','switch503','active']){
   const ctx=await b.newContext({reducedMotion:'reduce',serviceWorkers:'block',viewport:{width:1280,height:800}})
   const p=await ctx.newPage(); p.setDefaultTimeout(30000)
   const errors=[],calls=[],other=[],foreign=[];let next=false,readGrades,readAssignments,readTrend,release
   const gradeSeen=new Promise(r=>readGrades=r), assignmentSeen=new Promise(r=>readAssignments=r), trendSeen=new Promise(r=>readTrend=r), held=new Promise(r=>release=r)
   p.on('pageerror',e=>errors.push(e.message))
   await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('token','fixture-only');localStorage.setItem('locale','zh-CN');window.EventSource=class{close(){} addEventListener(){}}},origin)
   await p.routeWebSocket('**/*', ws=>ws.close())
   await p.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url()), q=u.searchParams,n=u.pathname
    if(u.origin!==origin){foreign.push(u.origin);return route.abort()}
    if(!n.startsWith('/api/')){const f=path.resolve(dist,path.extname(n)?'.'+n:'index.html');return f.startsWith(dist+path.sep)?route.fulfill({path:f}):route.abort()}
    const ok=data=>route.fulfill({json:{code:200,data}})
    if(req.method()!=='GET'&&!(req.method()==='POST'&&n==='/api/ability/student/dimension-insights')){errors.push(req.method()+':'+n);return route.abort()}
    if(n==='/api/users/profile')return ok({id:'12',username:'StudentFixture',role:'STUDENT'})
    if(n==='/api/students/my-courses/paged')return ok({items:[{id:101,title:'Class Alpha'},{id:102,title:'Class Beta'}],total:2})
    const course=q.get('courseId')
    if(n==='/api/grades/student/12/page'){
      const size=q.get('size');assert.ok(['500','1000'].includes(size));assert.ok(['101','102'].includes(course))
      calls.push(course+':G'+size)
      if(course==='102'&&size==='500'&&!next){next=true; readGrades();if(action!=='heldAssignment')await held;if(['grade503','switch503'].includes(action))return route.fulfill({status:503,json:{message:'synthetic failure'}})}
      return ok({items:[{assignmentId:Number(course),score:course==='101'?73:82,status:'published',isPublished:true,gradedAt:'2026-01-01'}]})
    }
    if(n==='/api/assignments'){assert.equal(q.get('size'),'1000');assert.ok(['101','102'].includes(course));calls.push(course+':A1000')
      if(course==='102'&&action==='heldAssignment'){readAssignments();await held}
      return ok({items:[{id:Number(course),title:'Assignment '+course}]})
    }
    other.push(req.method()+':'+n)
    return ok(/unread.*count/.test(n)?0:n==='/api/students/analysis'?{}:[])
   })
   try{
    await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
    const bounded=async (promise,label)=>{let h;try{return await Promise.race([promise,new Promise((_,rej)=>h=setTimeout(()=>rej(new Error(label+': '+JSON.stringify({calls,other,errors}))),30000))])}finally{clearTimeout(h)}}
    const until=async (f,why)=>{for(let i=0;i<1500&&!f();i++)await p.waitForTimeout(20);assert.ok(f(),why+': '+JSON.stringify({calls,errors,other}))}
    const choose=async title=>{await p.locator('button.ui-pill--select').first().click();await p.locator('.ui-popover-menu').getByRole('button',{name:title,exact:true}).click()}
    const seen=key=>calls.filter(x=>x===key).length
    await until(()=>seen('101:G1000')===1,'initial trend')
    await choose('Class Beta');await bounded(gradeSeen,'held beta grades')
    if(action==='heldAssignment')await bounded(assignmentSeen,'issued beta assignments')
    if(!['active','grade503'].includes(action)) {
      if(action==='left'){await p.getByRole('button',{name:'我的课程',exact:true}).click();await p.waitForURL('**/student/courses')}
      else {await choose('Class Alpha');await until(()=>seen('101:G1000')===2,'returned to alpha')
       if(action==='reentered'){await choose('Class Beta');await until(()=>seen('102:G1000')===1,'fresh beta trend')}}
    }
    const endpoint=action==='heldAssignment'?'/api/assignments':'/api/grades/student/12/page'
    const arrived=p.waitForResponse(r=>{const u=new URL(r.url());return u.pathname===endpoint&&u.searchParams.get('courseId')==='102'&&u.searchParams.get('size')===(action==='heldAssignment'?'1000':'500')})
    release();await (await arrived).finished()
    // Quiescence barrier after response interceptor / Promise callbacks and view jobs.
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))))
    const expectedBeta=action==='active'||action==='heldAssignment'?1:action==='grade503'||action==='switch503'?0:(action==='reentered'?1:0)+(guarded?0:1)
    if(expectedBeta)await until(()=>seen('102:A1000')>=expectedBeta,'beta assignment read')
    if(['active','grade503'].includes(action))await until(()=>seen('102:G1000')===1,'active beta trend')
    assert.equal(seen('102:A1000'),expectedBeta)
    const current=['active','reentered','grade503'].includes(action)?'102':'101'
    if(action!=='left'){
      const section=p.locator('.perf-section--large').last();await section.scrollIntoViewIfNeeded()
      const box=section.locator('.divide-y').first();await box.waitFor()
      if(action==='grade503')await box.getByText(/暂无|没有/).first().waitFor()
      else{const row=box.getByRole('button',{name:new RegExp('Assignment '+current)});await row.waitFor();assert.ok((await row.innerText()).includes(current==='102'?'82':'73'));assert.equal(await box.getByRole('button').count(),1)}
    }
    assert.deepEqual(errors,[]); console.log('PASS',JSON.stringify({action,calls,betaAssignmentReads:seen('102:A1000'),pageErrors:errors}))
   }finally{release();await ctx.close()}
  }
 }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
