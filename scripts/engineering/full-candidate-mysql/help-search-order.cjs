// Paired regression against the real compiled shared Help view, using only local synthetic GETs.
// node help-search-order.cjs <frontend-dist> before|after
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode=process.argv[3], after=mode==='after'
assert.ok(['before','after'].includes(mode))
const origin='http://127.0.0.1:47692', articles='/api/help/articles'
function gate() { let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve} }
function row(name) {return [{id:1,slug:'fixture',categoryId:9,title:name,contentMd:'Synthetic body',createdAt:new Date().toISOString()}]}
async function run(browser,name,role,locale) {
 const page=await browser.newPage({viewport:{width:1366,height:920},serviceWorkers:'block',reducedMotion:'reduce'})
 const seen=[], faults=[], writes=[], blocked=[], ancillary=[], controls=[], zh=locale==='zh-CN'
 const finish=(i,status=200,rows=[])=>controls[i-1].resolve({status,rows})
 const tick=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 const sent=async n=>{await page.waitForFunction(n=>window.tracked.length>=n,n);while(controls.length<n)await new Promise(r=>setTimeout(r,4))}
 const done=async i=>{await page.waitForFunction(i=>window.tracked[i-1]?.done,i);await tick()}
 const field=page.locator('#articles input').first(), section=page.locator('#articles'), titles=section.locator('h3')
 const empty=section.getByText(zh?'暂时没有匹配的帮助内容':'No matching help content yet',{exact:true})
 const loading=section.getByText(zh?'正在搜索帮助文章…':'Searching help articles…',{exact:true})
 const retry=section.getByRole('button',{name:zh?'重试':'Retry',exact:true})
 const title=async s=>assert.deepEqual(await titles.allTextContents(),[s])
 const nav=path=>page.evaluate(path=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(path),path)
 const metrics=async (hot,recent)=>{
  const list=await page.locator('main .grid.mb-8 .text-3xl.font-bold').allTextContents()
  assert.deepEqual(list.map(x=>x.trim()),['1',String(hot),'0',String(recent)])
 }
 const checkQuery=(i,q,sort='hot',category='')=>assert.deepEqual(seen[i-1],{q,sort,category})
 page.setDefaultTimeout(8000)
 try {
  await page.addInitScript(({locale,holdDebounce})=>{
   localStorage.setItem('token','fixture-only');localStorage.setItem('locale',locale)
   window.EventSource=class{addEventListener(){}close(){}}
   // Deterministically exercise the 220ms search-intent window, without sleeps.
   if(holdDebounce){
    const later=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window),pending=new Map();let id=-1000
    window.setTimeout=(fn,ms,...rest)=>{if(ms!==220)return later(fn,ms,...rest)
     pending.set(--id,()=>fn(...rest));return id}
    window.clearTimeout=n=>{if(!pending.delete(n))clear(n)}
    window.releaseDebounce=()=>{const batch=[...pending.values()];pending.clear();batch.forEach(f=>f());return batch.length}
   }
   window.tracked=[];const orig=XMLHttpRequest.prototype.open
   XMLHttpRequest.prototype.open=function(method,url,...rest){
    if(new URL(url,location.href).pathname==='/api/help/articles'){
     const item={done:false};window.tracked.push(item);this.addEventListener('loadend',()=>item.done=true,{once:true})
    }
    return orig.call(this,method,url,...rest)
   }
  },{locale,holdDebounce:name.startsWith('debounce')})
  page.on('pageerror',e=>faults.push(e.message))
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',async rt=>{
   const req=rt.request(),u=new URL(req.url())
   if(u.origin!==origin){blocked.push(u.origin);return rt.abort()}
   if(req.method()!=='GET'){writes.push(req.method()+' '+u.pathname);return rt.abort()}
   if(!u.pathname.startsWith('/api/')){
    const file=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html')
    return file.startsWith(dist+path.sep)?rt.fulfill({path:file}):rt.abort()
   }
   const ok=data=>rt.fulfill({json:{code:200,data}})
   if(u.pathname===articles){
    const c=gate();controls.push(c)
    seen.push({q:u.searchParams.get('q')||'',sort:u.searchParams.get('sort'),category:u.searchParams.get('categoryId')||''})
    const {status,rows}=await c.promise
    if(page.isClosed())return
    return status===200?ok(rows):rt.fulfill({status,json:{code:503,message:'fixture unavailable'}})
   }
   ancillary.push(u.pathname)
   if(u.pathname==='/api/users/profile')return ok({id:44,role,username:'Fixture'})
   if(u.pathname==='/api/help/categories')return ok([{id:9,name:'Fixture category'}])
   return ok(u.pathname.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(u.pathname)?0:[])
  })
  const base='/'+role.toLowerCase()+'/help'
  await page.goto(origin+base,{waitUntil:'domcontentloaded'});await sent(1);checkQuery(1,'')
  await section.getByRole('button',{name:'Fixture category',exact:true}).waitFor()
  await metrics(after?'—':0,after?'—':0)
  if(name==='rows' || name==='empty'){
   finish(1,200,name==='rows'?row('Warm'):[]);await done(1)
   if(name==='rows')await title('Warm');else assert.equal(await empty.count(),1)
   await metrics(name==='rows'?1:0,name==='rows'?1:0)
  } else if(name.startsWith('debounce')){
   await field.fill('Draft');await tick()
   if(name==='debounce old rows'){
    finish(1,200,row('Old draft result'));await done(1)
    if(after){assert.equal(await titles.count(),0);await loading.waitFor()}else await title('Old draft result')
    assert.equal(await page.evaluate(()=>window.releaseDebounce()),1);await sent(2);checkQuery(2,'Draft')
    finish(2,200,row('Final draft result'));await done(2);await title('Final draft result')
   }else if(name==='debounce sort'){
    await section.getByRole('button',{name:'Latest',exact:true}).click()
    await sent(2);checkQuery(2,'Draft','latest')
    assert.equal(await page.evaluate(()=>window.releaseDebounce()),after?0:1)
    if(!after){await sent(3);checkQuery(3,'Draft','latest');finish(3,200,row('Sorted'));await done(3)}
    finish(1);await done(1);finish(2,200,row('Sorted'));await done(2);await title('Sorted')
   }else{
    await nav('/student/courses');await page.waitForURL('**/student/courses');await tick()
    assert.equal(await page.evaluate(()=>window.releaseDebounce()),after?0:1)
    if(!after){await sent(2);checkQuery(2,'Draft');finish(2);await done(2)}
    finish(1);await done(1);await page.waitForURL('**/student/courses')
   }
  } else if(name==='revisit'){
   await nav('/student/courses');await page.waitForURL('**/student/courses')
   await nav(base);await sent(2);checkQuery(2,'');finish(2,200,row('Revisited'));await done(2)
   finish(1,200,row('Previous visit'));await done(1);await title(after?'Revisited':'Previous visit')
  } else if(name==='retry query'){
   finish(1);await done(1);await field.fill('Fixture term');await sent(2);finish(2);await done(2)
   await section.getByRole('button',{name:zh?'最新':'Latest',exact:true}).click();await sent(3);finish(3);await done(3)
   await section.getByRole('button',{name:'Fixture category',exact:true}).click();await sent(4);checkQuery(4,'Fixture term','latest','9')
   finish(4,503);await done(4);await metrics(after?'—':0,after?'—':0)
   if(after){
    assert.equal(await empty.count(),0);await retry.waitFor()
    await retry.evaluate(b=>{b.click();b.click()});await sent(5);checkQuery(5,'Fixture term','latest','9')
    assert.equal(await retry.count(),0);await loading.waitFor();finish(5,503);await done(5)
    await retry.click();await sent(6);checkQuery(6,'Fixture term','latest','9');finish(6,200,row('Recovered'))
    await done(6);await title('Recovered');await metrics(1,1);assert.equal(await retry.count(),0);assert.equal(await field.inputValue(),'Fixture term')
   }else{assert.equal(await retry.count(),0);await empty.waitFor()}
  }else {
   await field.fill('Current');await sent(2);checkQuery(2,'Current')
   if(name==='older empty while pending'){
    finish(1);await done(1);assert.equal(await empty.count(),after?0:1)
    if(after)await loading.waitFor();finish(2,200,row('Current result'));await done(2);await title('Current result')
   }else if(name==='late success current failure'){
    finish(2,503);await done(2);finish(1,200,row('Stale'));await done(1)
    if(after){assert.equal(await titles.count(),0);await retry.waitFor();assert.equal(await empty.count(),0)}
    else await title('Stale')
   }else{
    finish(2,200,name==='late rows after empty'?[]:row('Current result'));await done(2)
    const olderFails=name==='late failure after rows'
    finish(1,olderFails?503:200,row('Old result'));await done(1)
    if(name==='late rows after empty'&&after)await empty.waitFor()
    else await title(after||olderFails?'Current result':'Old result')
    assert.equal(await retry.count(),0)
   }
  }
  assert.equal(ancillary.filter(p=>p==='/api/help/categories').length,name==='revisit'?2:1)
  assert.deepEqual(writes,[]);assert.deepEqual(blocked,[])
  if(after||!['retry query','late success current failure'].includes(name))assert.deepEqual(faults,[])
  assert.equal(seen.length,name==='retry query'?(after?6:4):['rows','empty'].includes(name)?1:name==='debounce sort'&&!after?3:name==='debounce exit'&&after?1:2)
  console.log(JSON.stringify({mode,name,role,locale,articleGETs:seen.length,writes,uncaught:faults.length}))
 }finally{controls.forEach(c=>c.resolve({status:200,rows:[]}));await page.close()}
}
;(async()=>{
 const exe=process.env.CHROMIUM_EXECUTABLE
 const binary=!exe && (await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,args:binary?.args,executablePath:exe||await binary.executablePath()})
 try{
  for(const [name,role,locale] of [['rows','TEACHER'],['empty','ADMIN'],['late rows after rows','STUDENT'],['late rows after empty','TEACHER'],['late failure after rows','ADMIN'],['older empty while pending','STUDENT'],['late success current failure','STUDENT'],['retry query','TEACHER'],['retry query','STUDENT','zh-CN'],['revisit','STUDENT'],['debounce old rows','STUDENT'],['debounce sort','TEACHER'],['debounce exit','STUDENT']])
   if(!process.env.ONLY_CASE || RegExp(process.env.ONLY_CASE).test(name))await run(b,name,role,locale||'en-US')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
