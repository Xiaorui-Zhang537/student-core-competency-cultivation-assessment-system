// node student-analysis-compare-options-order.cjs <dist> before|after [case ...]
// Synthetic enrolled courses only. Exercise the actual compare dropdown; no real accounts or API traffic.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const [dir,mode,...only]=process.argv.slice(2),fixed=mode==='after'
assert.ok(dir&&['before','after'].includes(mode))
const dist=path.resolve(dir),origin='http://127.0.0.1:39102'
// Dispatch clicks on the actual rendered controls, without depending on animation timing.
const cases=['late','late503','empty','fallback','fallback503','ABA','pending','current503','currentFallback','currentEmpty','currentFallback503','avgPending','modeABA','unmount']
function latch(){let open;return {wait:new Promise(r=>open=r),open}}
async function run(browser,name){
 const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}}),p=await ctx.newPage()
 p.setDefaultTimeout(25000); const gate=latch(),options=[],fallbacks=[],invalid=[],errors=[],courses=[101,102,103],counts={}
 const tag=(id,seq)=>'Course-'+id+'-version-'+seq
 await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}};window.delivered=[];const send=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.send=function(...a){this.addEventListener('loadend',()=>{const k=this.getResponseHeader('X-Fixture-Key');if(k)setTimeout(()=>window.delivered.push(k),0)},{once:true});return send.apply(this,a)}},origin)
 await p.routeWebSocket('**/*',ws=>ws.close());p.on('pageerror',e=>errors.push(e.message))
 await p.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname
  if(u.origin!==origin){invalid.push(u.origin);return r.abort()}
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
  if(req.method()!=='GET'&&!(req.method()==='POST'&&['/api/ability/student/radar/compare','/api/ability/student/dimension-insights'].includes(k))){invalid.push(req.method()+':'+k);return r.abort()}
  const ok=(data,key,status=200)=>r.fulfill({status,headers:key?{'X-Fixture-Key':key}:{},json:{code:status,data}})
  if(k==='/api/users/profile')return ok({id:12,role:'STUDENT',username:'Synthetic'})
  if(k==='/api/students/my-courses/paged')return ok({items:courses.map(id=>({id,title:'Course '+id})),total:courses.length})
  if(k==='/api/students/assignments'){
   const q=Object.fromEntries(u.searchParams),id=Number(q.courseId),s=counts[id]=(counts[id]||0)+1,held=id===102&&s===1
   options.push(q)
   if(held&&!['fallback','fallback503','currentFallback','currentEmpty','currentFallback503'].includes(name))await gate.wait
   const empty=held&&['empty','fallback','fallback503','currentFallback','currentEmpty','currentFallback503','unmount'].includes(name)
   const err=held&&['late503','current503'].includes(name)
   return ok({items:empty?[]:[{id:id*10+s,title:tag(id,s)}]},'O'+id+'-'+s,err?503:200)
  }
  if(k==='/api/students/my-submissions'&&u.searchParams.size===1&&u.searchParams.has('courseId')){
   const q=Object.fromEntries(u.searchParams),id=Number(q.courseId);fallbacks.push(q)
   if(id===102&&['fallback','fallback503','currentFallback','currentEmpty','currentFallback503'].includes(name))await gate.wait
   const a={assignmentId:id*10+9,assignment:{title:'Fallback-'+id}}
   return ok({items:name==='currentEmpty'?[]:[a,a,{assignmentId:id*10+8},{}]},'F'+id,id===102&&['fallback503','currentFallback503'].includes(name)?503:200)
  }
  if(k==='/api/ability/student/radar/compare')return ok({dimensions:[],seriesA:{},seriesB:{}})
  if(k==='/api/ability/student/radar')return ok({dimensions:[],studentScores:[],classAvgScores:[]},'initial-radar')
  if(k==='/api/ability/student/dimension-insights')return ok({items:[]})
  return ok(/unread.*count/.test(k)?0:[])
 })
 const select=p.locator('button.ui-pill--select').first(),multi=p.locator('.ms-compact button.ui-pill--select').first(),switchMode=()=>p.locator('button[aria-pressed]').first().evaluate(b=>b.click())
 const choose=async id=>{await select.evaluate(b=>b.click());await p.locator('.ui-popover-menu').getByRole('button',{name:'Course '+id,exact:true}).evaluate(b=>b.click())}
 const delivered=key=>p.waitForFunction(k=>window.delivered.includes(k),key,{timeout:20000,polling:50})
 const labels=async()=>{await multi.evaluate(b=>b.click());const menu=p.locator('.ui-popover-menu');await menu.waitFor({state:'attached'});const xs=await menu.locator('label').allTextContents();await p.keyboard.press('Escape');return xs.map(x=>x.trim())}
 const opt=(id,s=1)=>({courseId:String(id),page:'1',size:'1000'})
 try{
  await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
  await delivered('initial-radar');await select.getByText('Course 101',{exact:true}).waitFor({timeout:45000});await switchMode();await delivered('O101-1')
  assert.deepEqual(await labels(),[tag(101,1)])
  await choose(102);await select.getByText('Course 102',{exact:true}).waitFor({state:'attached'})
  if(['fallback','fallback503','currentFallback','currentEmpty','currentFallback503'].includes(name))await delivered('O102-1')
  let snap=await labels();assert.deepEqual(snap,fixed?[]:[tag(101,1)],'stale while waiting')
  const expectedOpts=[opt(101),opt(102)],expectedFallback=[]
  let result
  if(name==='unmount'){
   await p.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/student/courses'));await multi.waitFor({state:'detached'});gate.open();await delivered('O102-1')
   if(!fixed){await delivered('F102');expectedFallback.push({courseId:'102'})}
  }else{
   if(name==='avgPending'){await p.locator('button.ui-pill--select').nth(1).evaluate(b=>b.click());await p.locator('.ui-popover-menu').getByRole('button').nth(1).evaluate(b=>b.click())}
   else if(name==='modeABA'){await switchMode();await multi.waitFor({state:'detached'});await switchMode();expectedOpts.push(opt(102));await delivered('O102-2')}
   else if(!['pending','current503','currentFallback','currentEmpty','currentFallback503'].includes(name)){await choose(103);expectedOpts.push(opt(103));await delivered('O103-1');assert.deepEqual(await labels(),[tag(103,1)]);if(name==='ABA'){await choose(102);expectedOpts.push(opt(102));await delivered('O102-2')}}
   gate.open();await delivered('O102-1')
   if(['fallback','fallback503','currentFallback','currentEmpty','currentFallback503'].includes(name)){await delivered('F102');expectedFallback.push({courseId:'102'})}
   if(name==='empty'&&!fixed){await delivered('F103');expectedFallback.push({courseId:'103'})}
   result=await labels()
   const wanted=['pending','avgPending'].includes(name)?[tag(102,1)]:['current503','currentEmpty','currentFallback503'].includes(name)?[]:name==='currentFallback'?['Fallback-102','#1028']:fixed?(['ABA','modeABA'].includes(name)?[tag(102,2)]:[tag(103,1)]):name==='empty'?['Fallback-103','#1038']:name==='fallback'?['Fallback-102','#1028']:['fallback503','late503'].includes(name)?[]:[tag(102,1)]
   assert.deepEqual(result,wanted)
  }
  assert.deepEqual(options,expectedOpts);assert.deepEqual(fallbacks,expectedFallback);assert.deepEqual(errors,[]);assert.deepEqual(invalid,[])
  console.log(JSON.stringify({name,mode,pending:snap,result,options,fallbacks,writes:0,pageErrors:0}))
 }catch(e){console.error(JSON.stringify({name,options,fallbacks,invalid,errors,delivered:await p.evaluate(()=>window.delivered).catch(()=>[])}));throw e}finally{gate.open();await ctx.close()}
}
;(async()=>{const bin=process.env.CHROMIUM_EXECUTABLE?null:(await import('@sparticuz/chromium')).default
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||await bin.executablePath(),args:bin?.args.filter(x=>!['--single-process','--no-zygote'].includes(x))||['--no-sandbox','--disable-dev-shm-usage']});try{for(const c of only.length?only:cases)await run(b,c)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
