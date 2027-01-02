// node initial-switch.cjs <dist> before|guarded — loopback synthetic, no live network.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require('playwright')
const dist=path.resolve(process.argv[2]), guarded=process.argv[3]==='guarded'
assert.ok(['before','guarded'].includes(process.argv[3]))
const origin='http://127.0.0.1:39027'
async function main(){
 const bin=(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,executablePath:await bin.executablePath(),args:bin.args})
 try{
  for(const action of ['switch-before-initial-grades']){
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
      if(course==='101'&&size==='500'&&!next){next=true; readGrades();if(action!=='heldAssignment')await held;if(['grade503','switch503'].includes(action))return route.fulfill({status:503,json:{message:'synthetic failure'}})}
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
    await bounded(gradeSeen,'initial grade held')
    await choose('Class Beta');assert.equal(seen('102:G500'),0)
    release();await until(()=>seen('102:G1000')===1,'trend now beta')
    const section=p.locator('.perf-section--large').last();await section.scrollIntoViewIfNeeded()
    const box=section.locator('.divide-y').first();await box.waitFor()
    await box.getByText(/暂无|没有/).first().waitFor()
    assert.equal(await box.getByRole('button').count(),0)
    assert.equal(seen('101:A1000'),guarded?0:1);assert.equal(seen('102:A1000'),0)
    // Reselecting after initialization can recover, but the first selection should not have been empty.
    await choose('Class Alpha');await until(()=>seen('101:G1000')===1,'alpha refreshed')
    await choose('Class Beta');await until(()=>seen('102:G1000')===2,'beta refreshed')
    const row=box.getByRole('button',{name:/Assignment 102/});await row.waitFor()
    assert.ok((await row.innerText()).includes('82'));assert.deepEqual(errors,[])
    console.log('PASS pre-existing initial selection gap',JSON.stringify({guarded,calls,emptyBeforeReselection:true,recovered:true}))
   }finally{release();await ctx.close()}
  }
 }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
