// Diagnostic of current product only; synthetic read-only real compiled SPA.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),origin='http://127.0.0.1:39914'
const ids=['101','102','103','104','105'],courses='/api/students/my-courses/paged',agg='/api/students/dashboard'
const payload=old=>({recentCourses:[{id:42,title:'Fixture course'}],pendingAssignments:old?ids.map(id=>({id:Number(id),title:'Fixture item '+id,dueDate:'2099-01-01 12:00:00'})):[],recentGrades:[],stats:{overallProgress:old?41:42,pendingAssignments:old?5:0}})
;(async()=>{
const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']})
const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
p.setDefaultTimeout(15000)
let hits=0,unblock,start;const held=new Promise(r=>unblock=r),second=new Promise(r=>start=r),lookups=[],calls=[],errors=[]
try {
 await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('token','fixture-only');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}};window.delivered=[];const old=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.send=function(...args){this.addEventListener('loadend',()=>{const key=this.getResponseHeader('X-Fixture');if(key)setTimeout(()=>window.delivered.push(key),0)},{once:true});return old.apply(this,args)}},origin)
 p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
 await p.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname
  if(req.method()!=='GET'||u.origin!==origin){errors.push(req.method()+' '+u.origin+k);return r.abort()}
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
  const ok=(d,key='')=>r.fulfill({json:{code:200,data:d,message:'Success'},headers:key?{'X-Fixture':key}:{}})
  if(k===agg){let i=++hits;calls.push('D'+i);if(i===2){start();await held}return ok(payload(i===1),'D'+i)}
  const match=k.match(/^\/api\/assignments\/(\d+)\/submission$/)
  if(match){lookups.push(match[1]);calls.push('S'+lookups.length);return r.fulfill({json:{code:200,message:'Success'},headers:{'X-Fixture':'S'+lookups.length}})}
  if(k===courses)return ok({page:1,size:12,total:1,totalPages:1,items:[{id:88,title:'Destination course',progress:20}]})
  if(k==='/api/users/profile')return ok({id:88,role:'STUDENT',username:'Fixture'})
  return ok(k.endsWith('/paged')?{items:[]}:k.includes('count')?0:[])
 })
 const go=url=>p.evaluate(url=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(url),url)
 const delivered=key=>p.waitForFunction(k=>window.delivered.includes(k),key)
 await p.goto(origin+'/student/dashboard');await delivered('D1')
 await delivered('S5');await p.locator('main h4').getByText('Fixture item 105',{exact:true}).waitFor()
 assert.deepEqual([...lookups].sort(),ids);await go('/student/courses');await p.getByText('Destination course',{exact:true}).first().waitFor()
 const marker=lookups.length;await go('/student/dashboard');await second
 await delivered('S10');assert.deepEqual(lookups.slice(marker).sort(),ids)
 const whileHeld=await p.evaluate(()=>({pastRows:[...document.querySelectorAll('main h4')].map(el=>el.textContent),loading:document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('student').loading}))
 unblock();await delivered('D2');await p.waitForFunction(()=>!Array.from(document.querySelectorAll('main h4')).some(el=>el.textContent?.startsWith('Fixture item ')))
 assert.equal(hits,2);assert.equal(lookups.length,10);assert.deepEqual(errors,[]);
 console.log('BASELINE duplicate previous dashboard-snapshot submission checks on remount before fresh aggregate response; authoritative new pending list empty',JSON.stringify({hits,previousIds:lookups.slice(0,marker),unnecessaryIds:lookups.slice(marker),whileHeld,calls,errors}))
}finally{unblock();await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
