// Actual compiled admin content tab, isolated GET fixtures, no external I/O.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39905', gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const list=[{id:17,chapterId:7,title:'Lesson fixture'}],pageOf=items=>({items,total:items.length,page:1,totalPages:1})
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}})
 const seen=gate(),release=gate(),done=gate(),reads=[],errors=[],writes=[]
 let ch=0,lesson=0,assignment=0,materials=0,notes=0
 try{
  p.setDefaultTimeout(17000)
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
   if(k==='/api/lessons/course/51/page')return ok(pageOf(list))
   if(k==='/api/teachers/analytics/course/51')return ok({totalStudents:0,totalAssignments:1})
   if(k==='/api/chapters/course/51'){
    reads.push('C');ch++
    if(ch===1&&scenario==='chapter-null')return ok(null)
    if(ch===1&&scenario==='base-error')return r.fulfill({status:503,json:{message:'Fixture chapter unavailable'}})
    return ok([{id:7,title:'Chapter fixture'}])
   }
   if(k==='/api/lessons/course/51'){
    reads.push('L');lesson++
    if(lesson===1&&scenario==='lesson-null')return ok(null)
    return ok(list)
   }
   if(k==='/api/assignments'){
    reads.push('A');assignment++;const attempt=assignment
    assert.equal(u.searchParams.get('courseId'),'51')
    if(attempt===1&&['slow','assignment-error','assignment-malformed','leave'].includes(scenario)){
      seen.resolve();await release.promise
      if(scenario==='assignment-error')await r.fulfill({status:503,json:{message:'Fixture assignment unavailable'}})
      else if(scenario==='assignment-malformed')await ok({items:{broken:true}})
      else await ok(pageOf([{id:11,lessonId:17,title:'Assignment old'}]))
      done.resolve();return
    }
    return ok(pageOf([{id:12,lessonId:17,title:'Assignment current'}]))
   }
   if(k==='/api/lessons/17/materials'){reads.push('F');materials++;return ok([])}
   if(k==='/api/admin/courses/51/lesson-notes'){reads.push('N');notes++;return ok(pageOf([{studentId:1,lessonId:17,notes:'Fixture note'}]))}
   if(k.includes('ability-reports')||k.includes('/admin/courses')||k.includes('/students'))return ok(pageOf([]))
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),aside=main.locator('aside'),heading=main.locator('section h4').first(),tab=name=>main.locator('button[aria-pressed]').filter({hasText:name})
  const wait=async f=>{for(let i=0;i<500;i++){if(await f())return;await p.waitForTimeout(20)}throw Error('not settled '+scenario)}
  const visible=async()=>{await aside.getByText('Chapter fixture',{exact:true}).waitFor();assert.equal(await heading.innerText(),'Lesson fixture');await wait(()=>materials>=1&&notes>=1)}
  const frame=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const message=main.getByText('Related assignments could not be loaded.',{exact:true})
  const retry=main.locator('section').getByRole('button',{name:'Retry',exact:true})
  await p.goto(origin+'/admin/courses/51?tab=content',{waitUntil:'domcontentloaded'})
  if(['slow','assignment-error','assignment-malformed','leave'].includes(scenario)){
   await seen.promise;await frame()
   if(after){await visible();assert.equal(await main.getByText('Assignment old',{exact:true}).count(),0)}
   else {assert.equal(await aside.count(),0);assert.equal(materials,0);assert.equal(notes,0)}
   console.log('HELD ASSIGNMENTS',mode,scenario,JSON.stringify({directory:await aside.count(),materials,notes}))
   if(scenario==='leave'){
    await tab('Students').click();await aside.waitFor({state:'detached'})
    await tab('Content').click();await visible();await main.getByText('Assignment current',{exact:true}).waitFor()
    release.resolve();await done.promise;await p.waitForLoadState('networkidle')
    assert.equal(await main.getByText('Assignment old',{exact:true}).count(),0)
    assert.deepEqual([ch,lesson,assignment],[2,2,2])
   }else{
    release.resolve();await done.promise;await visible()
    if(scenario==='slow'){await main.getByText('Assignment old',{exact:true}).waitFor();assert.equal(assignment,1)}
    else if(after||scenario==='assignment-error'){
     await message.waitFor();await retry.click();await main.getByText('Assignment current',{exact:true}).waitFor()
     assert.deepEqual([ch,lesson,assignment,materials,notes],[1,1,2,1,1])
    }else{assert.equal(await message.count(),0);assert.equal(assignment,1)}
   }
  }else if(scenario==='base-error'||after){
   const alert=main.getByRole('alert');await alert.waitFor();assert.equal(await aside.count(),0);assert.equal(assignment,0)
   await alert.getByRole('button',{name:'Retry',exact:true}).click();await visible()
   await main.getByText('Assignment current',{exact:true}).waitFor();assert.deepEqual([ch,lesson,assignment],[2,2,1])
  }else{
   await aside.waitFor();await wait(()=>assignment===1);assert.equal(await main.getByRole('alert').count(),0)
   if(scenario==='lesson-null')assert.equal(await aside.getByRole('button').count(),0)
   assert.deepEqual([ch,lesson],[1,1])
  }
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
  console.log('PASS',mode,scenario,JSON.stringify({reads,ch,lesson,assignment,materials,notes,nonGET:writes.length}))
 }catch(e){console.error(scenario,reads);throw e}
 finally{release.resolve();await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const s of ['slow','assignment-error','assignment-malformed','leave','chapter-null','lesson-null','base-error'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
