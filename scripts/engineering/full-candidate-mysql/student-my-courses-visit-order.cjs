// Usage: node student-my-courses-visit-order.cjs DIST before|after
// Synthetic, GET-only, intercepted loopback traffic. No service is contacted.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert.ok(['before','after'].includes(mode))
const after = mode === 'after', origin = 'http://127.0.0.1:39747'
const mine = '/api/students/my-courses/paged', catalog = '/api/courses'
const row = title => ({id:41,title,teacherName:'Fixture teacher',category:'Fixture', progress:40})
const paged = items => ({page:1,totalPages:1,total:items.length,items})
function gate(){let release;const promise = new Promise(r=>{release=r});return {promise,release}}
async function run(browser, scenario) {
 const ctx = await browser.newContext({serviceWorkers:'block', reducedMotion:'reduce',viewport:{width:1440,height:960}})
 const p = await ctx.newPage(), errors=[], writes=[], reads=[], held=gate()
 const firstHeld = !['ordinary','empty','primary error'].includes(scenario)
 let n=0
 try{
  p.setDefaultTimeout(10000)
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{
   localStorage.setItem('token','fixture-only'); localStorage.setItem('locale','zh-CN')
   window.EventSource=class{addEventListener(){} close(){}}
   const open=XMLHttpRequest.prototype.open
   window.readMarks=[]
   XMLHttpRequest.prototype.open=function(method,url,...args){
    const u = new URL(url,location.href), mark={path:u.pathname,size:u.searchParams.get('size'),done:false}
    window.readMarks.push(mark); this.addEventListener('loadend',()=>mark.done=true,{once:true})
    return open.call(this,method,url,...args)
   }
  })
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async rt=>{
   const req=rt.request(), u=new URL(req.url())
   if(u.origin!==origin)return rt.abort()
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
    if(i===1 && firstHeld)await held.promise
    if(scenario==='primary error'||scenario==='warm cache'&&i===2||scenario==='old error'&&i===1)
     return rt.fulfill({status:503,json:{message:'fixture list unavailable'}})
    const rows=scenario==='empty'||scenario==='late empty'&&i===1?[]:[row(i===1?'Old fixture course':'Current fixture course')]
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
  if(!firstHeld){
   await marks(1,catalog,'20');await settle()
   if(scenario==='ordinary')await visible('Old fixture course')
   else {
    await visible('没有找到课程')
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
 try{for(const s of ['late replace','late empty','old error','leave','warm cache','ordinary','empty','primary error'])await run(browser,s)}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
