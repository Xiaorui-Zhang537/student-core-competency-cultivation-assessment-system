// node student-analysis-summary-retry.cjs <dist> before|after [case ...]
// All requests intercepted locally; the one read-only insights POST returns synthetic data.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir, mode, ...only] = process.argv.slice(2)
assert.ok(dir && ['before','after'].includes(mode))
const fixed = mode === 'after', dist = path.resolve(dir), origin = 'http://127.0.0.1:39161'
const cases = ['healthy','zero','recover','repeatZh','switchRetry','leaveInitial','leaveRetry','noCourse']
const summary = '/api/students/analysis', insights = '/api/ability/student/dimension-insights'
const wait = ms => new Promise(r=>setTimeout(r,ms))
async function until(fn,msg){for(let i=0;i<300;i++){if(await fn())return;await wait(40)}throw Error(msg)}
function latch(){let resolve;return {wait:new Promise(r=>resolve=r),open:()=>resolve()}}
async function run(browser,name){
  assert.ok(cases.includes(name))
  const locale=name==='repeatZh'?'zh-CN':'en-US'
  const initialOK=['healthy','zero'].includes(name), leave=name.startsWith('leave'), noCourse=name==='noCourse'
  const ctx=await browser.newContext({reducedMotion:'reduce',serviceWorkers:'block',viewport:{width:1280,height:820}}),p=await ctx.newPage()
  p.setDefaultTimeout(15000)
  const calls=[], unexpected=[], jsErrors=[], gate=latch()
  const count=k=>calls.filter(v=>v===k).length
  await p.addInitScript(({origin,locale})=>{if(location.origin!==origin)return;localStorage.setItem('locale',locale);localStorage.setItem('token','fixture');window.EventSource=class{close(){}addEventListener(){}}
    // Observe the actual XHR lifecycle, then allow its promise handlers to finish.
    window.__summarySettled=0
    const open=XMLHttpRequest.prototype.open
    XMLHttpRequest.prototype.open=function(method,url,...rest){
      if(new URL(url,location.href).pathname==='/api/students/analysis'){
        this.addEventListener('loadend',()=>setTimeout(()=>window.__summarySettled++,0),{once:true})
      }
      return open.call(this,method,url,...rest)
    }
  },{origin,locale})
  p.on('pageerror',e=>jsErrors.push(e.message))
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url()),key=u.pathname,q=u.searchParams
    if(u.origin!==origin){unexpected.push(u.origin);return r.abort()}
    if(!key.startsWith('/api/')){const f=path.resolve(dist,path.extname(key)?'.'+key:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
    if(req.method()!=='GET'&&!(req.method()==='POST'&&key===insights)){unexpected.push(req.method()+' '+key);return r.abort()}
    const ok=data=>r.fulfill({json:{data,code:200,message:'ok'}}), fail=()=>r.fulfill({status:503,json:{code:503,data:null,message:'summary fixture unavailable'}})
    if(key===summary){assert.equal(u.search,'');calls.push('summary');const n=count('summary')
      if(name==='leaveInitial'&&n===1||n===2)await gate.wait
      if(!initialOK && (n===1 || (name==='repeatZh' && n===2)))return fail()
      const kpi=name==='zero'?{avgScore:0,completionRate:0,studyHours:0,activeDays:0}:{avgScore:86,completionRate:73,studyHours:17,activeDays:4}
      return ok({kpi})
    }
    if(key==='/api/users/profile')return ok({id:'12',username:'Fixture',role:'STUDENT'})
    if(key==='/api/students/my-courses/paged')return ok({items:noCourse?[]:[{id:101,title:'Class Alpha'},{id:102,title:'Class Beta'}],total:noCourse?0:2})
    const course=q.get('courseId')
    if(key.match(/\/grades\/student\/12\/page$/)){
      calls.push('G'+q.get('size')+':'+course)
      return ok({items:[{assignmentId:Number(course),score:78,status:'published',isPublished:true,gradedAt:'2026-01-01',feedback:'Teacher feedback '+course}]})
    }
    if(key==='/api/assignments'){calls.push('assignment:'+course);return ok({items:[{id:Number(course),title:'Task '+course}]})}
    if(key==='/api/ability/student/radar'){calls.push('radar:'+course);return ok({dimensions:[],studentScores:[],classAvgScores:[]})}
    if(key===insights){calls.push('insights:'+req.postDataJSON().courseId);return ok({items:[]})}
    if(key.endsWith('/report/latest-by-context')){calls.push('report:'+course);return ok(null)}
    if(key.endsWith('/student/goals'))calls.push('goals')
    if(key.endsWith('/ability/dimensions'))calls.push('dimensions')
    return ok(/unread.*count/.test(key)?0:[])
  })
  const timeoutLabel=locale==='zh-CN'?'暂时无法加载学习概况。':'Could not load your learning summary.'
  const error=p.getByRole('heading',{name:timeoutLabel}),retry=p.getByRole('button',{name:/^(Retry|重试)$/}),select=p.locator('button.ui-pill--select').first(),kpis=p.locator('.perf-section--small').first().locator('.text-3xl')
  const ready=async()=>{assert.deepEqual(await kpis.allTextContents().then(a=>a.map(s=>s.trim())),name==='zero'?['0','0%','0','0']:['86','73%','17','4'])}
  const leavePage=()=>p.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/student/courses'))
  const settle=()=>p.waitForFunction(()=>window.__summarySettled>=1,null,{timeout:15000,polling:50})
  const response=()=>p.waitForResponse(r=>new URL(r.url()).pathname===summary)
  try{
    const first=response();await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
    if(name==='leaveInitial'){await until(()=>count('summary')===1,'initial request started');await leavePage();await p.waitForURL('**/student/courses');gate.open()}
    const resp=await first;await resp.finished();await settle()
    if(name==='leaveInitial'){assert.equal(count('G1000:101'),0)}
    else if(!fixed&&!initialOK){
      await p.getByRole('status').filter({hasText:/loading analytics|加载.*中|加载分析/i}).first().waitFor()
      assert.equal(await retry.count(),0);assert.equal(await select.count(),0);assert.equal(count('G1000:101'),0)
    }else{
      if(!noCourse){await select.waitFor();await until(()=>count('report:101')===1,'completed initial handoff')
        // Require the lazy assignment section to actually render, not just the GET.
        const rows=p.locator('.perf-section--large').last()
        await rows.scrollIntoViewIfNeeded();await rows.getByRole('button',{name:/Task 101/}).waitFor()
      }
      if(initialOK)await ready()
      else{
        await error.waitFor();await retry.waitFor();assert.equal(await kpis.count(),0)
        await select.evaluate(el=>window.__savedKpiSelect=el)
        const before=calls.filter(x=>x!=='summary').slice().sort()
        const second=response();await retry.evaluate(el=>{el.click();el.click()})
        await until(()=>count('summary')===2,'second KPI request started')
        assert.equal(await retry.count(),0)
        assert.equal(await select.evaluate(el=>el===window.__savedKpiSelect),true)
        if(name==='switchRetry'){
          await select.click();await p.locator('.ui-popover-menu').getByRole('button',{name:'Class Beta',exact:true}).click()
          await until(()=>count('report:102')===1,'new course handoff while pending')
        }
        if(name==='leaveRetry'){await leavePage();await p.waitForURL('**/student/courses')}
        gate.open();await (await second).finished()
        if(name==='repeatZh'){
          await error.waitFor();const third=response();await retry.click();await (await third).finished()
        }
        if(name==='leaveRetry'){assert.equal(await error.count(),0);assert.match(p.url(),/\/student\/courses$/)}
        else{
          await kpis.first().waitFor();await ready()
          assert.equal(await select.evaluate(el=>el===window.__savedKpiSelect),true)
          if(name==='switchRetry')assert.ok((await select.innerText()).includes('Class Beta'))
          else assert.deepEqual(calls.filter(x=>x!=='summary').slice().sort(),before,'KPI retry did not repeat unrelated analysis reads')
        }
      }
    }
    assert.equal(count('summary'),!fixed||initialOK||name==='leaveInitial'?1:name==='repeatZh'?3:2)
    if(!noCourse){assert.equal(count('radar:101'),1);assert.equal(count('insights:101'),1)}
    if(fixed)assert.deepEqual(jsErrors,[])
    assert.deepEqual(unexpected,[])
    console.log(JSON.stringify({mode,name,calls,jsErrors,unexpected}))
  }finally{gate.open();await ctx.close()}
}
;(async()=>{
 const bin=process.env.CHROMIUM_EXECUTABLE?null:(await import('@sparticuz/chromium')).default
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||await bin.executablePath(),args:bin?.args||['--no-sandbox','--disable-dev-shm-usage']})
 try{for(const name of only.length?only:cases)await run(b,name)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
