// Compiled teacher course route: assignment/chapter reads don't wait on per-row material fetches.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39899', gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const rows=[{id:23,courseId:701,title:'First lesson',chapterId:31},{id:24,courseId:701,title:'Second lesson',chapterId:31}]
const fixtureFiles=[{id:42,originalName:'Retained notes.pdf'}]
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
 const seen=gate(),release=gate(),done=gate(),errors=[],writes=[],reads=[]
 let lists=0,assign=0,chapters=0,f23=0,f24=0
 try{
  p.setDefaultTimeout(18000)
  await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'){writes.push(req.method()+k);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:19,role:'TEACHER',username:'Fixture'})
   if(k==='/api/courses/701')return ok({id:701,teacherId:19,title:'Fixture seminar'})
   if(k==='/api/courses')return ok({items:[],total:0,totalPages:1})
   if(k==='/api/files/related'){const purpose=u.searchParams.get('purpose');reads.push(purpose);return ok(purpose==='course_material'?fixtureFiles:[])}
   if(k==='/api/lessons/course/701'){reads.push('L');lists++;return ok(scenario==='refresh'&&lists===2?[rows[1]]:[rows[0]])}
   if(k==='/api/lessons/23/materials'){
    reads.push('F23');f23++
    if(f23===1){seen.resolve();await release.promise;await (scenario==='failure'?r.fulfill({status:503,json:{message:'Synthetic material unavailable'}}):ok(fixtureFiles));done.resolve();return}
    return ok(fixtureFiles)
   }
   if(k==='/api/lessons/24/materials'){reads.push('F24');f24++;return ok(fixtureFiles)}
   if(k==='/api/assignments'){reads.push('A');assign++;assert.equal(u.searchParams.get('courseId'),'701');return ok({items:[{id:8,lessonId:scenario==='refresh'?24:23,assignmentType:'course_bound',title:'Bound homework'}]})}
   if(k==='/api/chapters/course/701'){reads.push('C');chapters++;return ok([{id:31,title:'Chapter One',orderIndex:1}])}
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.locator('main'),row=title=>main.locator('[draggable="true"]').filter({hasText:title}),button=(where,name)=>where.getByRole('button',{name,exact:true})
  const wait=async f=>{for(let i=0;i<500;i++){if(await f())return;await p.waitForTimeout(20)}throw Error('not settled '+scenario)}
  const bound=async title=>{await button(row(title),'Bound homework').waitFor();await button(row(title),'Chapter One').waitFor()}
  const material=title=>button(row(title),'Retained notes.pdf')
  const frame=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  await p.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'});await seen.promise;await row('First lesson').waitFor();await frame()
  if(after){await wait(()=>assign===1&&chapters===1);if(scenario!=='refresh')await bound('First lesson')}
  else{assert.equal(assign,0);assert.equal(chapters,0)}
  assert.equal(await material('First lesson').count(),0)
  console.log('HELD',mode,scenario,JSON.stringify({assignmentGets:assign,chapterGets:chapters}))
  if(scenario==='leave'){
   await main.locator('nav span.cursor-pointer').click();await p.waitForURL(u=>u.pathname==='/teacher/courses')
   const mark=reads.slice();release.resolve();await done.promise;await frame()
   assert.deepEqual(reads,mark)
   assert.equal(assign,after?1:0);assert.equal(chapters,after?1:0)
  }else if(scenario==='refresh'){
   await button(main,'Reload').press('Enter');await row('Second lesson').waitFor();await material('Second lesson').waitFor()
   assert.equal(await row('First lesson').count(),0)
   release.resolve();await done.promise;await bound('Second lesson');assert.equal(await row('First lesson').count(),0)
   assert.equal(lists,2);assert.equal(f23,1);assert.equal(f24,1)
  }else{
   release.resolve();await done.promise;await bound('First lesson')
   if(scenario==='failure'){
    const retry=row('First lesson').getByRole('button',{name:'Retry',exact:true});await retry.waitFor();await retry.click()
    await material('First lesson').waitFor();assert.equal(f23,2)
   }else{await material('First lesson').waitFor();assert.equal(f23,1)}
   assert.equal(lists,1);assert.equal(f24,0)
  }
  if(scenario!=='leave'){assert.equal(assign,1);assert.equal(chapters,1)}
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS',mode,scenario,JSON.stringify({reads,nonGET:writes.length}))
 }catch(e){console.error(scenario,reads);throw e}
 finally{release.resolve();await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const s of ['normal','failure','refresh','leave'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
