// node probe.cjs <dist> before|eager — loopback synthetic, no live network.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require('playwright')
const dist=path.resolve(process.argv[2]), eager=process.argv[3]==='eager'
const origin='http://127.0.0.1:39027'
async function main(){
 const bin=(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,executablePath:await bin.executablePath(),args:bin.args})
 try{
  for(const action of ['stable','publish','rename','grade503']){
   const ctx=await b.newContext({reducedMotion:'reduce',serviceWorkers:'block',viewport:{width:1280,height:800}})
   const p=await ctx.newPage(); p.setDefaultTimeout(12000)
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
    if(n==='/api/students/my-courses/paged')return ok({items:[{id:101,title:'Analytics Course'}],total:1})
    const grades=[{assignmentId:11,score:72,isPublished:true,status:'published',gradedAt:'2026-01-01'}]
    if(n==='/api/grades/student/12/page'){
      calls.push('G'+q.get('size'));assert.equal(q.get('courseId'),'101');assert.equal(q.get('page'),'1')
      if(q.get('size')==='500'){readGrades();await held;if(action==='grade503')return route.fulfill({status:503,json:{message:'synthetic failure'}})}
      else {assert.equal(q.get('size'),'1000');readTrend()}
      if(next&&action==='publish')grades.push({assignmentId:12,score:91,isPublished:true,status:'published',gradedAt:'2026-01-02'})
      return ok({items:grades})
    }
    if(n==='/api/assignments'){calls.push('A'+q.get('size'));assert.equal(q.get('courseId'),'101');assert.equal(q.get('size'),'1000');const rows=[{id:11,title:(next&&action==='rename')?'Revised task wording':'Original task wording'}]
      if(action==='publish'&&next)rows.push({id:12,title:'New graded task'})
      await ok({items:rows});readAssignments();return
    }
    other.push(req.method()+':'+n)
    return ok(/unread.*count/.test(n)?0:n==='/api/students/analysis'?{}:[])
   })
   try{
    await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
    const bounded=async (promise,label)=>{let h;try{return await Promise.race([promise,new Promise((_,rej)=>h=setTimeout(()=>rej(new Error(label+': '+JSON.stringify({calls,other,errors}))),12000))])}finally{clearTimeout(h)}}
    await bounded(gradeSeen,'first grades')
    if(eager)await bounded(assignmentSeen,'eager course read')
    const seenBefore=calls.filter(x=>x==='A1000').length
    assert.equal(seenBefore,eager?1:0)
    next=true;release();await bounded(trendSeen,'trend read')
    const section=p.locator('.perf-section--large').last()
    await section.scrollIntoViewIfNeeded()
    const box=section.locator('.divide-y').first();await box.waitFor()
    const rows=box.getByRole('button')
    const expected=action==='grade503'?0:action==='publish'&&!eager?2:1
    if(expected)await rows.nth(expected-1).waitFor()
    else await box.getByText(/暂无|没有/).first().waitFor()
    const titles=await rows.allInnerTexts()
    assert.equal(titles.length,expected)
    if(expected){assert.ok(titles[0].includes(action==='rename'&&!eager?'Revised task wording':'Original task wording'));assert.ok(titles[0].includes('72'))}
    if(expected===2){assert.ok(titles[1].includes('New graded task'));assert.ok(titles[1].includes('91'))}
    assert.deepEqual(errors,[]);assert.equal(calls.filter(c=>c==='G500').length,1);assert.equal(calls.filter(c=>c==='G1000').length,1)
    assert.equal(calls.filter(c=>c==='A1000').length,action==='grade503'&&!eager?0:1)
    console.log('PASS',JSON.stringify({action,seenBefore,calls,rows:titles,pageErrors:errors}))
   }finally{release();await ctx.close()}
  }
 }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
