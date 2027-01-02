// Normal compiled teacher course detail; the only measured operation is reading the ID
// of a synthetic file coming back from JSON. Same values and order; no source instrumentation.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3]
assert(['before','after'].includes(mode));const after=mode==='after'
const origin='http://127.0.0.1:39687'
const count=6
const wait=async(fn,label)=>{const end=Date.now()+25000;while(!await fn()){assert(Date.now()<end,label);await new Promise(r=>setTimeout(r,20))}}
const frame=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
const token=(scope,id,name,original=true)=>({_measure:scope,id,...(original?{originalName:name}:{fileName:name})})
function rowsFor(lesson,n,revision=0,course=701){
 const prefix=course+'-'+lesson+'-'+revision
 const v=Array.from({length:n},(_,i)=>token('L',i%2===0?1000+i:String(1000+i),'File '+prefix+'-'+(i+1),i%3!==0))
 // duplicate numeric/string ID: selection order remains unchanged; first exact match.
 if(n>=8){v[0].originalName='Priority '+prefix;v[1]=token('L',String(v[0].id),'Second duplicate');v[2]=token('L','0007','Non-canonical seven');v[3]=token('L',88,'');v[4]=token('L',89,'',false)}
 return v
}
function labels(xs,lib){
 return xs.map(({id})=>{const selected=Number(id),key=String(selected),m=xs.find(x=>String(x.id)===key)||lib.find(x=>String(x.id)===key);return m?.originalName||m?.fileName||'#'+selected}).join(', ')
}
function library(tag){return [...Array.from({length:40},(_,i)=>token('G',6000+i,tag+' other '+i)),token('G',7,tag+' first seven'),token('G','7',tag+' second seven'),token('G',1000,tag+' cannot override local'),token('G',88,tag+' cannot override nameless local')]}
async function run(browser,n,scenario){
 const pg=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:920}})
 const main=pg.locator('main'), log=[],errors=[],held=[],posts=[],unexpected=[]
 let current=701,lectureRead=0,libN=0
 try{
 pg.setDefaultTimeout(18000)
 await pg.addInitScript(()=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}
   window.fixtureIds={L:0,G:0};const parse=JSON.parse
   JSON.parse=function(...args){const o=parse.apply(this,args);if(Array.isArray(o?.data))for(const x of o.data){if(x?._measure==='L'||x?._measure==='G'){const id=x.id,k=x._measure;Object.defineProperty(x,'id',{enumerable:true,configurable:true,get(){window.fixtureIds[k]++;return id}})}}return o}
 })
 pg.on('pageerror',e=>errors.push(e.message));await pg.routeWebSocket('**/*',s=>s.close())
 await pg.route('**/*',async r=>{
 const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
 if(u.origin!==origin){unexpected.push('origin');return r.abort()}
 if(m!=='GET'){
  if(scenario==='retained'&&m==='POST'&&k==='/api/files/upload'){posts.push(m+' '+k);return r.fulfill({json:{code:200,data:{id:987}}})}
  unexpected.push(m+' '+k);return r.abort()
 }
 if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
 const ok=data=>r.fulfill({json:{code:200,data}});const fail=()=>r.fulfill({status:503,json:{message:'Synthetic unavailable'}})
 if(k==='/api/users/profile')return ok({id:19,role:'TEACHER',username:'Fixture'})
 if(/^\/api\/courses\/(701|702)$/.test(k)){current=Number(k.split('/').at(-1));log.push(current+':C');return ok({id:current,teacherId:19,title:'Course '+current})}
 if(k==='/api/files/related'){
  const c=Number(u.searchParams.get('relatedId')),purpose=u.searchParams.get('purpose')
  if(purpose==='course_video'){log.push(c+':V');return ok([])}
  assert.equal(purpose,'course_material');log.push(c+':M')
  if(c===702)return fail()
  libN++;if(libN===1)return scenario==='retained'?ok(library('First library')):fail()
  held.push(r);return
 }
 if(/^\/api\/lessons\/course\/(701|702)$/.test(k)){const c=Number(k.split('/').at(-1));lectureRead++;log.push(c+':lessons');return ok(Array.from({length:c===701?count:1},(_,i)=>({id:c*100+i,courseId:c,title:'Lesson '+c+' '+i})))}
 if(/^\/api\/lessons\/\d+\/materials$/.test(k)){const id=Number(k.split('/')[3]);log.push('files:'+id);return ok(rowsFor(id%100,n,lectureRead,Math.floor(id/100)))}
 if(k==='/api/assignments'){log.push(current+':assign');return ok({items:[],total:0})}
 if(k.startsWith('/api/chapters/course/')){log.push(current+':chapters');return ok([])}
 if(k==='/api/courses')return ok({items:[{id:702,title:'Course 702',teacherId:19,status:'PUBLISHED',category:'art'}],total:1,page:1,size:10,totalPages:1})
 return ok(/unread.*count/i.test(k)?0:[])
 })
 const row=(i,c=701)=>main.locator('[draggable=true]').filter({has:pg.getByText('Lesson '+c+' '+i,{exact:true})})
 const expectNames=async(lib,rev=lectureRead,c=701)=>{
   for(let i=0;i<(c===701?count:1);i++){const exp=labels(rowsFor(i,n,rev,c),lib)
    if(exp)await row(i,c).getByText(exp,{exact:true}).first().waitFor()
    else await row(i,c).getByText('Could not load course materials.',{exact:true}).first().waitFor()
   }
 }
 const validateReady=async(lib)=>{
  for(let i=0;i<count;i++){
   if(n===0){await row(i).getByRole('button',{name:'Pick material',exact:true}).waitFor();continue}
   const expected=rowsFor(i,n,lectureRead).map(({id})=>{const key=String(Number(id)),m=lib.find(x=>String(x.id)===key);return m?.originalName||m?.fileName||key})
   await wait(async()=>JSON.stringify(await row(i).locator('.ui-chip').allTextContents().then(x=>x.map(t=>t.trim())))===JSON.stringify(expected),'ready chips')
  }
 }
 const release=async(data,fail=false)=>{const r=held.shift();assert(r);await r.fulfill(fail?{status:503,json:{message:'Synthetic unavailable'}}:{json:{code:200,data}});await frame(pg)}
 const reset=()=>pg.evaluate(()=>{window.fixtureIds.L=window.fixtureIds.G=0})
 const ids=()=>pg.evaluate(()=>({...window.fixtureIds}))
 await pg.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'})
 await wait(()=>log.includes('701:chapters')&&log.filter(x=>x.startsWith('files:')).length===count,'course initialization')
 const error=main.getByRole('alert').filter({hasText:'Could not load course materials.'})
 if(scenario==='retained'){
  const lib=library('First library');await validateReady(lib);await frame(pg);await reset()
  await main.locator('input[type=file]').first().setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('fixture')})
  await wait(()=>held.length===1,'mock upload refresh');await expectNames(lib);await frame(pg)
  console.log('OBSERVE',mode,'ready to held refresh (includes other rendering)',JSON.stringify(await ids()))
  await release(null,true);await error.waitFor();await expectNames(lib);await frame(pg)
 }else{
  await error.waitFor();await expectNames([]);await frame(pg)
 }
 const retained=scenario==='retained'?library('First library'):[]
 // Measure one ordinary error -> loading render, with confirmed row files and no response in flight from other sections.
 const mark=log.length
 await reset()
 await error.getByRole('button',{name:'Retry',exact:true}).click()
 await wait(()=>held.length===1,'held retry');await frame(pg)
 if(n)await expectNames(retained)
 const read=await ids();assert.deepEqual(log.slice(mark),['701:M'])
 assert(n===0?read.L===0:read.L>0,'ID instrumentation present for local files')
 console.log('MEASURE',mode,scenario,'lessons',count,'files/lesson',n,'decoded-file id reads',JSON.stringify(read))
 if(n>=8){
  if(after)assert(read.L<=count*n*2+2,'local index must be linear per render')
  else assert(read.L>=count*(n-5)*(n-4)/2,'baseline repeated scan observed')
 }
 if(n<=1)assert.equal(read.L,count*n,'single/empty fast path unchanged')
 if(scenario==='retained'&&n>=8)assert(after?read.G===0:read.G>=count*40,'warm retained index vs repeated scans')
 await release(library('Recovered'));await validateReady(library('Recovered'));await frame(pg)
 // Ready state: unrelated text entry must not visit lesson member file IDs.
 await reset();await main.getByPlaceholder('e.g., Lesson 1 Introduction',{exact:true}).fill('unsaved local draft');await frame(pg)
 const ready=await ids();assert.equal(ready.L,0);assert.equal(ready.G,0)
 assert.deepEqual(log.slice(mark),['701:M'])
 if(scenario==='retained'){
  await main.locator('input[type=file]').first().setInputFiles({name:'second-fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('fixture')})
  await wait(()=>held.length===1,'new snapshot held');await expectNames(library('Recovered'));await release(null,true)
  await error.waitFor();await expectNames(library('Recovered'))
  await main.getByRole('button',{name:'Reload',exact:true}).click();await wait(()=>lectureRead===2,'new rows');await expectNames(library('Recovered'),2)
  await main.locator('nav span.cursor-pointer').click();await pg.waitForURL(u=>u.pathname==='/teacher/courses')
  await main.getByRole('heading',{name:'Course 702',exact:true}).click();await pg.waitForURL(u=>u.pathname==='/teacher/courses/702')
  await wait(()=>log.includes('702:chapters'),'new course');await expectNames([],lectureRead,702)
  assert.equal(await main.getByText(/First library|Recovered first seven/).count(),0)
 }
 assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);assert.equal(posts.length,scenario==='retained'?2:0)
 console.log('PASS',mode,scenario,n,'ready reads',JSON.stringify(ready),'mock uploads',posts.length)
 }catch(e){console.error('FAIL',mode,scenario,n,JSON.stringify(log),JSON.stringify(errors));throw e}
 finally{await pg.close()}
}
;(async()=>{const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{for(const n of (process.argv.includes('--retained')?[]:process.argv.includes('--smoke')?[64]:[8,32,64,1,0]))await run(browser,n,'failure');if(!process.argv.includes('--smoke'))await run(browser,32,'retained')}
 finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
