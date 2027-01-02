// Real teacher route, both per-course libraries intercepted and gated independently.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39903',gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const fixtures={M:[{id:42,originalName:'Material.pdf'}],V:[{id:43,originalName:'Video.mp4'}]}
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
 const gates={M:{seen:gate(),release:gate(),done:gate()},V:{seen:gate(),release:gate(),done:gate()}},reads=[],errors=[],writes=[],times={M:0,V:0}
 try{
  p.setDefaultTimeout(15000)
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
   if(k==='/api/files/related'){
    const what={course_material:'M',course_video:'V'}[u.searchParams.get('purpose')];assert(what);assert.equal(u.searchParams.get('relatedId'),'701');reads.push(what);times[what]++
    if(times[what]===1){const g=gates[what];g.seen.resolve();await g.release.promise
      await (scenario==='material-error'&&what==='M'?r.fulfill({status:503,json:{message:'Fixture unavailable'}}):ok(fixtures[what]));g.done.resolve();return}
    return ok(fixtures[what])
   }
   if(k==='/api/lessons/course/701'){reads.push('L');return ok([{id:23,courseId:701,title:'Synthetic lesson'}])}
   if(k==='/api/lessons/23/materials'){reads.push('F');return ok([{id:42,originalName:'Bound material'}])}
   if(k==='/api/assignments'){reads.push('A');return ok({items:[{id:9,lessonId:23,assignmentType:'course_bound',title:'Bound assignment'}],total:1})}
   if(k==='/api/chapters/course/701'){reads.push('C');return ok([])}
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.locator('main'),visible=t=>main.getByText(t,{exact:true}).first().waitFor()
  const wait=async f=>{for(let i=0;i<500;i++){if(await f())return;await p.waitForTimeout(20)}throw Error('not settled '+scenario)}
  const frame=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const send=async k=>{gates[k].release.resolve();await gates[k].done.promise;await frame()}
  await p.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'});await gates.M.seen.promise
  if(after)await gates.V.seen.promise
  else assert.equal(times.V,0)
  assert(!reads.includes('L'))
  console.log('HELD MATERIAL',mode,scenario,JSON.stringify({materials:times.M,videos:times.V,lesson:reads.includes('L')}))
  if(scenario==='leave'){
   await main.locator('nav span.cursor-pointer').click();await p.waitForURL(u=>u.pathname==='/teacher/courses')
   const mark=reads.slice();await send('M');if(after)await send('V');assert.deepEqual(reads,mark);assert.equal(times.V,after?1:0)
  }else{
   if(after&&scenario!=='video-slow'){
    await send('V');await visible('Video.mp4');assert.equal(await main.getByText('Material.pdf',{exact:true}).count(),0);assert(!reads.includes('L'))
    await send('M')
   }else{
    await send('M');if(scenario!=='material-error')await visible('Material.pdf');await gates.V.seen.promise
    assert(!reads.includes('L'));await send('V');await visible('Video.mp4')
   }
   await main.getByRole('button',{name:'Bound assignment',exact:true}).waitFor();await wait(()=>reads.includes('C'))
   assert.deepEqual(reads.slice(0,2).sort(),['M','V']);assert.deepEqual(reads.slice(2),['L','F','A','C'])
   if(scenario==='material-error'){
    const alert=main.getByRole('alert').filter({hasText:'Could not load course materials.'});await alert.waitFor()
    await alert.getByRole('button',{name:'Retry',exact:true}).click();await visible('Material.pdf');assert.equal(times.M,2);assert.equal(times.V,1)
   }else{await visible('Material.pdf');assert.equal(times.M,1);assert.equal(times.V,1)}
  }
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
  console.log('PASS',mode,scenario,JSON.stringify({reads,nonGET:writes.length}))
 }catch(e){console.error(scenario,reads);throw e}
 finally{gates.M.release.resolve();gates.V.release.resolve();await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const s of ['material-slow','video-slow','material-error','leave'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
