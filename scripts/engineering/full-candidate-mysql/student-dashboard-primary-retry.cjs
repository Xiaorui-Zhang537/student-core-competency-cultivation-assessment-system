// node student-dashboard-primary-retry.cjs <dist> before|after [case ...]
// Real SPA, intercepted synthetic loopback GETs only. No writes, real accounts or network service.
const assert=require('node:assert/strict'),path=require('node:path'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [dir,mode,...only]=process.argv.slice(2),fixed=mode==='after',dist=path.resolve(dir),origin='http://127.0.0.1:39914'
assert.ok(dir&&['before','after'].includes(mode))
const cases=['primary','recover','repeated','doubleRetry','zero','fallback','cached','staleFailure','staleSuccess']
const agg='/api/students/dashboard',courses='/api/students/my-courses/paged'
const data=(title,progress=0)=>({recentCourses:title?[{id:42,title}]:[],pendingAssignments:[],recentGrades:[],stats:{overallProgress:progress}})
async function run(browser,name){
 assert.ok(cases.includes(name));const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce'}),p=await ctx.newPage()
 p.setDefaultTimeout(16000);let hits=0,opts=0,signal,started;const held=new Promise(r=>signal=r),first=new Promise(r=>started=r)
 const bad=[],errors=[],reads=[];const failed=i=>(['primary','recover','repeated','doubleRetry'].includes(name)&&i===1)||(name==='repeated'&&i===2)||(name==='cached'&&i===2)||(name==='staleFailure'&&i===1)||(name==='staleSuccess'&&i===2)
 await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('token','fixture-only');localStorage.setItem('locale','zh-CN');window.EventSource=class{addEventListener(){}close(){}};window.delivered=[];const old=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.send=function(...args){this.addEventListener('loadend',()=>{const key=this.getResponseHeader('X-Fixture');if(key)setTimeout(()=>window.delivered.push(key),0)},{once:true});return old.apply(this,args)}},origin)
 p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
 await p.route('**/*',async route=>{
 const req=route.request(),u=new URL(req.url()),k=u.pathname
 if(req.method()!=='GET'||u.origin!==origin){bad.push(req.method()+' '+u.origin+k);return route.abort()}
 if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?route.fulfill({path:f}):route.abort()}
 const reply=(d,key='',status=200)=>route.fulfill({status,json:{code:status,data:d,message:status===503?'Fixture unavailable':'ok'},headers:key?{'X-Fixture':key}:{}})
 if(k===agg){assert.equal(u.search,'');const i=++hits;reads.push('dashboard');if(i===1){started();if(name.startsWith('stale'))await held}
 if(name==='doubleRetry'&&i===2)await held
 return reply(name==='zero'?data(null):name==='fallback'?data(null,71):data('Course '+i,40+i),'D'+i,failed(i)?503:200)}
 if(k===courses&&u.searchParams.get('size')==='5'){++opts;reads.push('courses:1:5');assert.equal(u.searchParams.get('page'),'1');return reply({items:[]},'F',name==='fallback'?503:200)}
 if(k===courses)return reply({items:[{id:88,title:'Destination course'}],total:1})
 if(k==='/api/users/profile')return reply({id:88,role:'STUDENT',username:'Fixture'})
 return reply(k.endsWith('/paged')?{items:[]}:k.includes('count')?0:[])
 })
 const alert=p.locator('main div[role=alert]').filter({has:p.locator('button')})
 const retry=alert.getByRole('button'),progress=p.locator('main div.text-4xl')
 const delivered=key=>p.waitForFunction(k=>window.delivered.includes(k),key)
 const expect=async(text,retrying)=>{if(text!==null){await progress.getByText(text,{exact:true}).or(progress.filter({hasText:text})).first().waitFor();assert.equal((await progress.innerText()).trim(),text)}else{await alert.waitFor();assert.equal(await progress.count(),0)}
 if(retrying){await retry.waitFor()}else{assert.equal(await retry.count(),0)}}
 const go=async url=>{await p.evaluate(url=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(url),url)}
 try{
 await p.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});await first
 if(name.startsWith('stale')||name==='cached'){
 if(name==='cached'){await delivered('D1');await expect('41.00%',false)}
 await go('/student/courses');await p.getByText('Destination course',{exact:true}).first().waitFor();await go('/student/dashboard');await delivered('D2')
 if(name.startsWith('stale')){signal();await delivered('D1')}
 if(name==='staleFailure'){await expect('42.00%',false)}
 else if(name==='cached'){await expect('41.00%',fixed);if(fixed){assert.match(await alert.innerText(),/上次/);await retry.click();await delivered('D3');await expect('43.00%',false)}}
 else await expect(fixed?null:'0.00%',fixed)
 }else{
 await delivered('D1');if(name==='zero'||name==='fallback'){await delivered('F');await expect(name==='zero'?'0.00%':'71.00%',false)}
 else {await expect(fixed?null:'0.00%',fixed)
 if(fixed&&['recover','repeated','doubleRetry'].includes(name)){if(name==='doubleRetry'){await retry.evaluate(b=>{b.click();b.click()});signal()}else await retry.click();await delivered('D2');if(name==='repeated'){await expect(null,true);await retry.click();await delivered('D3');await expect('43.00%',false)}else await expect('42.00%',false)}}
 }
 assert.equal(hits,name.startsWith('stale')?2:name==='cached'?(fixed?3:2):fixed&&['recover','doubleRetry'].includes(name)?2:fixed&&name==='repeated'?3:1)
 assert.equal(opts,['zero','fallback'].includes(name)?1:0);assert.deepEqual(bad,[]);assert.deepEqual(errors,[])
 console.log(JSON.stringify({name,mode,hits,opts,reads,progress:await progress.allTextContents(),retry:await retry.count(),writes:0,pageErrors:0}))
 }finally{signal();await ctx.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const n of only.length?only:cases)await run(b,n)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
