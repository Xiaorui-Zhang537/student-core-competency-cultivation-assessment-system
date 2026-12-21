// Usage: node student-my-courses-visit-order.cjs DIST before|after [--retry-ui] [--recovery-only]
// Synthetic, GET-only, intercepted loopback traffic. No service is contacted.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert.ok(['before','after'].includes(mode))
const after = mode === 'after', origin = 'http://127.0.0.1:39747'
const retryUI = process.argv.includes('--retry-ui')
assert.ok(!retryUI || after)
const recoveryCases = ['retry rows', 'retry empty', 'retry filter', 'retry exit', 'retry revisit', 'retry English']
const mine = '/api/students/my-courses/paged', catalog = '/api/courses'
const row = title => ({id:41,title,teacherName:'Fixture teacher',category:'Fixture', progress:40})
const paged = items => ({page:1,totalPages:1,total:items.length,items})
function gate(){let release;const promise = new Promise(r=>{release=r});return {promise,release}}
async function run(browser, scenario) {
 const ctx = await browser.newContext({serviceWorkers:'block', reducedMotion:'reduce',viewport:{width:1440,height:960}})
 const p = await ctx.newPage(), errors=[], writes=[], reads=[], held=gate()
 const recovery = recoveryCases.includes(scenario), en = scenario === 'retry English'
 const firstHeld = !recovery && !['ordinary','empty','primary error'].includes(scenario)
 let n=0
 try{
  p.setDefaultTimeout(10000)
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(locale=>{
   localStorage.setItem('token','fixture-only'); localStorage.setItem('locale',locale)
   window.EventSource=class{addEventListener(){} close(){}}
   const open=XMLHttpRequest.prototype.open
   window.readMarks=[]
   XMLHttpRequest.prototype.open=function(method,url,...args){
    const u = new URL(url,location.href), mark={path:u.pathname,size:u.searchParams.get('size'),done:false}
    window.readMarks.push(mark); this.addEventListener('loadend',()=>mark.done=true,{once:true})
    return open.call(this,method,url,...args)
   }
  },en?'en-US':'zh-CN')
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async rt=>{
   const req=rt.request(), u=new URL(req.url())
   if(u.origin!==origin){errors.push('Unexpected origin '+u.origin);return rt.abort()}
   if(!u.pathname.startsWith('/api/')){
    const file=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html')
    return file.startsWith(dist+path.sep)?rt.fulfill({path:file}):rt.abort()
   }
   if(req.method()!=='GET'){writes.push(req.method()+' '+u.pathname);return rt.abort()}
   const ok=data=>rt.fulfill({json:{code:200,data}})
   if(u.pathname===mine && u.searchParams.get('size')==='12'){
    const i=++n
    reads.push('own')
    assert.equal(u.searchParams.get('page'),'1');assert.equal(u.searchParams.has('q'),false)
    if(i===1 && firstHeld || recovery && i===2) await held.promise
    if(recovery && (i===1 || i===2 && !['retry exit','retry filter','retry English'].includes(scenario)))
     return rt.fulfill({status:503,json:{message:'fixture list unavailable'}})
    if(scenario==='primary error'||scenario==='warm cache'&&i===2||scenario==='old error'&&i===1)
     return rt.fulfill({status:503,json:{message:'fixture list unavailable'}})
    const rows=scenario==='empty'||scenario==='late empty'&&i===1||['retry empty','retry revisit'].includes(scenario)&&i===3?[]:[row(i===1?'Old fixture course':'Current fixture course')]
    return ok(paged(rows))
   }
   if(u.pathname===catalog){
    reads.push('catalog');assert.equal(u.searchParams.get('page'),'1');assert.equal(u.searchParams.get('size'),'20')
    return ok(paged([{id:90,title:'Catalog fixture'}]))
   }
   if(u.pathname==='/api/users/profile')return ok({id:'42',role:'STUDENT',username:'Fixture'})
   if(u.pathname==='/api/students/dashboard')return ok({stats:{},recentCourses:[row('Separate dashboard course')],pendingAssignments:[]})
   return ok(/unread.*count/i.test(u.pathname)?0:u.pathname.endsWith('/paged')?paged([]):[])
  })
  const marks=async(n,path=mine,size='12',done=true)=>p.waitForFunction(
   ([n,path,size,done])=>window.readMarks.filter(x=>x.path===path&&x.size===size&&(!done||x.done)).length>=n,[n,path,size,done])
  const settle=()=>p.waitForFunction(()=> new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))),null,{timeout:5000})
  const visible=name=>p.getByRole('heading',{name,exact:true}).waitFor()
  const back=async()=>{await p.getByRole('button',{name:'我的课程',exact:true}).first().click();await p.waitForURL('**/student/courses')}
  await p.goto(origin+'/student/courses',{waitUntil:'domcontentloaded'})
  await marks(1,mine,'12',false)
  const emptyTitle=en?'No courses found':'没有找到课程'
  const failedTitle=en?'Could not load your courses':'暂时无法加载我的课程'
  const retry=p.getByRole('main').getByRole('button',{name:en?'Retry':'重试',exact:true})
  if(recovery){
   await marks(1,catalog,'20');await settle()
   if(!retryUI){
    await visible(emptyTitle)
    assert.equal(await retry.count(),0)
    assert.deepEqual(reads,['own','catalog'])
   }else{
    await visible(failedTitle);assert.equal(await p.getByRole('heading',{name:emptyTitle,exact:true}).count(),0)
    if(scenario==='retry filter')await p.getByRole('main').getByRole('textbox').fill('not a match')
    await retry.evaluate(button=>{button.click();button.click()})
    await marks(2,mine,'12',false)
    await p.getByText(en?'Loading my courses...':'正在加载我的课程...',{exact:true}).waitFor()
    assert.deepEqual(reads,['own','catalog','own']);assert.equal(await retry.count(),0)
    if(scenario==='retry exit'||scenario==='retry revisit'){
     await p.getByRole('button',{name:/^(工作台|仪表盘|Dashboard)$/i}).first().click()
     await p.waitForURL('**/student/dashboard');await visible('Separate dashboard course')
     if(scenario==='retry revisit'){
      await back();await visible(emptyTitle);await marks(2,catalog,'20')
      held.release();await marks(3);await settle()
      await visible(emptyTitle);assert.equal(await retry.count(),0)
      assert.deepEqual(reads,['own','catalog','own','own','catalog'])
     }else{
      held.release();await marks(2);await settle();await visible('Separate dashboard course')
      assert.deepEqual(reads,['own','catalog','own'])
     }
    }else{
     held.release();await marks(2);await settle()
     if(scenario==='retry rows'||scenario==='retry empty'){
      await visible(failedTitle);await retry.click();await marks(3);await settle()
      await visible(scenario==='retry rows'?'Current fixture course':emptyTitle)
      assert.deepEqual(reads,['own','catalog','own','own'])
     }else if(scenario==='retry filter'){
      const input=p.getByRole('main').getByRole('textbox')
      assert.equal(await input.inputValue(),'not a match')
      await visible(emptyTitle);await input.fill('');await visible('Current fixture course')
      assert.deepEqual(reads,['own','catalog','own'])
     }else{
      await visible('Current fixture course');assert.deepEqual(reads,['own','catalog','own'])
     }
     assert.equal(await retry.count(),0)
    }
   }
  }else if(!firstHeld){
   await marks(1,catalog,'20');await settle()
   if(scenario==='ordinary')await visible('Old fixture course')
   else {
    await visible(scenario==='primary error'&&retryUI?failedTitle:emptyTitle)
    assert.equal(await retry.count(),scenario==='primary error'&&retryUI?1:0)
    if(scenario==='primary error')await p.getByText('fixture list unavailable',{exact:true}).first().waitFor()
   }
   await p.getByRole('button',{name:'浏览课程',exact:true}).click();await visible('Catalog fixture')
   assert.deepEqual(reads,['own','catalog'])
  }else{
   await p.getByRole('button',{name:/^(工作台|仪表盘|Dashboard)$/i}).first().click();await p.waitForURL('**/student/dashboard')
   await visible('Separate dashboard course')
   if(scenario==='warm cache'||scenario==='leave'){
    held.release();await marks(1);await settle()
    if(!after)await marks(1,catalog,'20')
    assert.deepEqual(reads,after?['own']:['own','catalog'])
    if(scenario==='warm cache'){
     await back();await visible('Old fixture course');await marks(after?1:2,catalog,'20')
     await p.getByText('fixture list unavailable',{exact:true}).first().waitFor()
     if(after){
      const input=p.getByRole('main').getByRole('textbox')
      await input.fill('not a match');await visible(emptyTitle);assert.equal(await retry.count(),0)
      await input.fill('');await visible('Old fixture course')
     }
     assert.deepEqual(reads,after?['own','own','catalog']:['own','catalog','own','catalog'])
    }
   }else{
    await back();await visible('Current fixture course');await marks(1,catalog,'20')
    held.release();await marks(2);await settle()
    if(!after)await marks(2,catalog,'20')
    if(after||scenario==='old error')await visible('Current fixture course')
    else if(scenario==='late empty')await visible('没有找到课程')
    else await visible('Old fixture course')
    assert.deepEqual(reads,after?['own','own','catalog']:['own','own','catalog','catalog'])
   }
  }
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
  console.log(JSON.stringify({mode,scenario,reads,writes,pageerrors:errors}))
 }finally{held.release();await ctx.close()}
}
;(async()=>{
 const exe=process.env.CHROMIUM_EXECUTABLE
 const bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const browser=await chromium.launch({headless:true,args:bin?.args,executablePath:exe||await bin.executablePath()})
 const history=['late replace','late empty','old error','leave','warm cache','ordinary','empty','primary error']
 const cases=process.argv.includes('--recovery-only')?recoveryCases:[...history,...(retryUI?recoveryCases:[])]
 try{for(const s of cases)await run(browser,s)}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
