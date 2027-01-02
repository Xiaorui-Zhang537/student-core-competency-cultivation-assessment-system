// Compiled student route, synthetic XHR only (including the read-only insights POST).
// node student-analysis-catalog-read.cjs <dist> before|after [slow|unavailable|empty|enrollment503|goals503]
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [directory, mode, ...selected] = process.argv.slice(2)
assert(directory && ['before','after'].includes(mode))
const dist = path.resolve(directory), fixed = mode === 'after', origin = 'http://127.0.0.1:39458'
const cases = ['slow','unavailable','empty','enrollment503','goals503']
function latch() { let open; const done = new Promise(r=>open=r); return {done,open} }
async function until(predicate,message) {
  const stop=Date.now()+25000
  while(!predicate()){assert(Date.now()<stop,message);await new Promise(r=>setTimeout(r,50))}
}
async function run(browser, name) {
  assert(cases.includes(name))
  const ctx = await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1380,height:900}})
  const p = await ctx.newPage(), gate = latch(), calls=[], errors=[]
  const count = k => calls.filter(x=>x===k).length
  const paged = (items,size) => ({items,page:1,size,total:items.length,totalPages:1})
  const enrolled = {id:101,title:'Fixture enrolled course',teacherName:'Teacher',progress:40}
  const empty = ['empty','enrollment503'].includes(name)
  const summary = '/api/students/analysis', insights='/api/ability/student/dimension-insights', badCatalog = 'Catalog size 100 fixture unavailable'
  p.setDefaultTimeout(25000)
  p.on('pageerror', e=>errors.push(e.message))
  try {
    await p.addInitScript(({origin,watchToast})=>{
      if(location.origin!==origin)return
      localStorage.setItem('token','fixture'); localStorage.setItem('locale','en-US')
      window.EventSource=class{close(){}addEventListener(){}}
      // Observe the real toast when rendered; it may auto-dismiss before the idle feedback read settles.
      if(watchToast){
        window.__catalogErrorShown=false
        const observer=new MutationObserver(()=>{
          if([...document.querySelectorAll('.toast-card')].some(el=>el.textContent.includes(watchToast))){
            window.__catalogErrorShown=true;observer.disconnect()
          }
        })
        observer.observe(document,{subtree:true,childList:true,characterData:true})
      }
    },{origin,watchToast:name==='unavailable'?badCatalog:null})
    await p.routeWebSocket('**/*', ws=>ws.close())
    await p.route('**/*',async route=>{
      const req=route.request(), u=new URL(req.url()), k=u.pathname, size=u.searchParams.get('size')
      if(u.origin!==origin || (req.method()!=='GET' && !(k===insights && req.method()==='POST'))){
        errors.push(req.method()+' '+u.origin+k);return route.abort()
      }
      if(!k.startsWith('/api/')){
        const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return file.startsWith(dist+path.sep)?route.fulfill({path:file}):route.abort()
      }
      const ok=data=>route.fulfill({json:{code:200,data}}), fail=message=>route.fulfill({status:503,json:{code:503,message}})
      if(k==='/api/users/profile')return ok({id:12,username:'Fixture student',role:'STUDENT'})
      if(k==='/api/students/my-courses/paged'){
        calls.push('mine:'+size)
        if(name==='enrollment503')return fail('Enrolled courses fixture unavailable')
        return ok(paged(empty?[]:[enrolled],Number(size)))
      }
      if(k==='/api/courses'){
        assert.deepEqual([...u.searchParams].sort(),[['page','1'],['size',size]]);assert(['20','100'].includes(size))
        calls.push('catalog:'+size)
        if(size==='100'){
          if(name==='slow')await gate.done
          if(name==='unavailable')return fail(badCatalog)
        }
        return ok(paged([{id:202,title:'Fixture catalog '+size,teacherName:'Teacher'}],Number(size)))
      }
      if(k===summary){calls.push('summary');return ok({kpi:{avgScore:86,completionRate:73,studyHours:17,activeDays:4}})}
      if(k==='/api/ability/student/radar'){
        assert.equal(u.searchParams.get('courseId'),'101');calls.push('radar')
        return ok({dimensions:['Knowledge'],studentScores:[77],classAvgScores:[69]})
      }
      if(k===insights){
        assert.equal(String(req.postDataJSON().courseId),'101');calls.push('insights')
        return ok({items:[{name:'Knowledge',score:77,analysis:'Course-specific fixture insight',suggestion:'Fixture suggestion'}]})
      }
      if(k==='/api/assignments'){
        assert.equal(u.searchParams.get('courseId'),'101');calls.push('assignments')
        return ok(paged([{id:501,title:'Fixture task'}],1000))
      }
      if(k==='/api/ability/dimensions'){calls.push('dimensions');return ok([])}
      if(k==='/api/ability/student/goals'){
        calls.push('goals')
        if(name==='goals503' && count('goals')===1)return fail('Goal fixture unavailable')
        return ok([])
      }
      if(k==='/api/students/courses/101/participants'){calls.push('chat:participants');return ok({teachers:[],classmates:[]})}
      if(k.includes('/grades/student/12/page')){calls.push('grade:'+size);return ok(paged([],Number(size)))}
      if(k.endsWith('/report/latest-by-context')){calls.push('latest');return ok(null)}
      return ok(/unread.*count/i.test(k)?0:[])
    })
    const kpis=p.locator('.perf-section--small').first().locator('.text-3xl')
    const ready=async(visit)=>{
      await p.waitForFunction(()=>document.querySelector('.perf-section--small .text-3xl')?.textContent.trim()==='86',null,{polling:100,timeout:25000})
      assert.deepEqual((await kpis.allTextContents()).map(v=>v.trim()),['86','73%','17','4'])
      if(!empty){
        await p.locator('.collapse-content').getByText('Course-specific fixture insight',{exact:true}).waitFor({state:'attached'})
        // Include the idle feedback handoff, rather than ending at the first visible KPI.
        await until(()=>count('latest')===visit && count('chat:participants')===1,'Feedback/contact reads did not finish')
      }
    }
    const nav=async(label,url)=>{
      // Keyboard activation avoids timing the magnifying dock's pointer animation.
      await p.getByRole('button',{name:label,exact:true}).first().press('Enter')
      await p.waitForURL('**'+url)
    }
    await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
    if(name==='slow' && !fixed){
      // The mounted route still displays its placeholder KPIs while the unrelated XHR is held.
      await until(()=>count('catalog:100')===1,'Catalog request did not start')
      await kpis.first().waitFor()
      assert.deepEqual((await kpis.allTextContents()).map(v=>v.trim()),['0','0%','0','0'])
      for(const k of ['summary','radar','insights','assignments','grade:500'])assert.equal(count(k),0,k)
      gate.open()
    }
    await ready(1)
    if(name==='slow' && fixed){assert.equal(count('catalog:100'),0);gate.open()}
    if(name==='unavailable'){
      if(!fixed)await p.waitForFunction(()=>window.__catalogErrorShown===true,null,{polling:100})
      assert.equal(await p.evaluate(()=>window.__catalogErrorShown),!fixed)
    }
    if(name==='goals503'){
      const err=p.locator('div.border-rose-200').filter({hasText:'Goal fixture unavailable'})
      await err.getByRole('button',{name:'Retry',exact:true}).click()
      await err.waitFor({state:'hidden'}); assert.equal(count('goals'),2)
    }
    let visits=1
    if(name==='slow'){
      // Real SPA controls. The actual store modal must show the fresh 20-item query, never the unrelated 100-item query.
      await nav('My Courses','/student/courses'); await p.getByRole('heading',{name:enrolled.title,exact:true}).first().waitFor()
      await p.getByRole('button',{name:'Browse Courses',exact:true}).click()
      const modal=p.locator('.modal-shell').filter({has:p.getByRole('heading',{name:'Course Store',exact:true})})
      await modal.getByRole('heading',{name:'Fixture catalog 20',exact:true}).waitFor()
      assert.equal(await modal.getByText('Fixture catalog 100',{exact:true}).count(),0)
      await modal.getByRole('button',{name:'Close',exact:true}).click()
      await nav('Performance','/student/analysis');await ready(2);visits=2
      assert.equal(count('mine:12'),1);assert.equal(count('catalog:20'),1)
    }
    assert.equal(count('catalog:100'),fixed?0:1)
    // Cold chat-contact initialization independently reads size=1000 once; each Analysis visit reads it once.
    assert.equal(count('mine:1000'),visits+1);assert.equal(count('summary'),visits)
    assert.equal(count('goals'),name==='goals503'?2:visits);assert.equal(count('dimensions'),visits)
    for(const k of ['radar','insights','assignments','grade:500','grade:1000','latest'])assert.equal(count(k),empty?0:visits,k)
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode,name,calls}))
  } catch(e) {
    console.error(JSON.stringify({mode,name,calls,errors,kpis:(await p.locator('.perf-section--small .text-3xl').allTextContents()).slice(0,6)})); throw e
  } finally {gate.open();await ctx.close()}
}
;(async()=>{
  const bin=process.env.CHROMIUM_EXECUTABLE?null:(await import('@sparticuz/chromium')).default
  const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||await bin.executablePath(),args:bin?.args||['--no-sandbox','--disable-dev-shm-usage']})
  try{for(const name of selected.length?selected:cases)await run(b,name)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
