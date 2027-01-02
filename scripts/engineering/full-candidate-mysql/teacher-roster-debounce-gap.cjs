// node teacher-roster-debounce-gap.cjs DIST before|after [--smoke]
// Compiled teacher route, synthetic read-only responses. Hold only the 250 ms request timer.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert(['before', 'after'].includes(mode))
const after = mode === 'after', origin = 'http://127.0.0.1:39143'
const roster = '/api/teachers/analytics/course/51/students'
const query = {page:'1', size:'20', sortBy:'radar'}
const data = (name, total) => ({
  items: name ? [{studentId:1, studentName:name, studentNo:'TEST-1', averageGrade:86, progress:60, activityLevel:'medium', radarArea:100}] : [],
  total, averageGrade:86, averageProgress:60, activeStudents:1, passRate:100
})
const menu = {
  sort:['Sort by radar area','Sort by name','sortBy','name'],
  progress:['All progress','In progress','progress','in-progress'],
  grade:['All grades','Good (80-89)','grade','good'],
  activity:['All activity','Medium','activity','medium'],
  size:['20','10','size','10']
}
async function scenario(browser, name) {
  const p = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1440,height:960}})
  p.setDefaultTimeout(7000)
  const reads=[], calls=[], errors=[], writes=[], external=[]
  try {
    await p.addInitScript(() => {
      localStorage.setItem('locale','en-US'); localStorage.setItem('token','fixture-teacher')
      window.EventSource = class { addEventListener(){} close(){} }
      const set=window.setTimeout.bind(window), clear=window.clearTimeout.bind(window)
      let seq=-1; const jobs=new Map()
      window.__hold=false
      window.setTimeout=(fn,ms,...args)=>{
        if (!window.__hold || ms!==250) return set(fn,ms,...args)
        const id=seq--; jobs.set(id,()=>fn(...args)); return id
      }
      window.clearTimeout=id=>{ if(!jobs.delete(id)) clear(id) }
      window.__pending=()=>jobs.size
      window.__flush=()=>{ const list=[...jobs.values()]; jobs.clear(); list.forEach(f=>f()); return list.length }
      const open=XMLHttpRequest.prototype.open
      window.__rosterSettled=0
      XMLHttpRequest.prototype.open=function(method,url,...args) {
        if(String(url).split('?')[0].endsWith('/analytics/course/51/students'))
          this.addEventListener('loadend',()=>++window.__rosterSettled,{once:true})
        return open.call(this,method,url,...args)
      }
    })
    p.on('pageerror',e=>errors.push(e.message)); await p.routeWebSocket('**/*',ws=>ws.close())
    await p.route('**/*',async r=>{
      const req=r.request(), u=new URL(req.url()), k=u.pathname
      if(req.method()!=='GET'){writes.push(req.method()+' '+k); return r.abort()}
      if(u.origin!==origin){external.push(u.origin);return r.abort()}
      if(!k.startsWith('/api/')){
        const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return file.startsWith(dist+path.sep)?r.fulfill({path:file}):r.abort()
      }
      calls.push(k+u.search)
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(k===roster){reads.push({r,q:Object.fromEntries(u.searchParams)});return}
      if(k==='/api/users/profile')return ok({id:12,username:'Fixture',role:'TEACHER'})
      if(k==='/api/courses/51')return ok({id:51,title:'Synthetic course'})
      return ok(/unread.*count/i.test(k)?0:[])
    })
    const main=p.locator('main.flex-1'), input=main.locator('input.search-field')
    const row=s=>main.locator('tbody').getByText(s,{exact:true})
    const card=main.locator('.text-3xl.font-bold').first(), total=()=>card.innerText()
    const next=main.locator('button.pg-btn').nth(2)
    async function waitRead(n, expected){
      const end=Date.now()+7000
      while(!reads[n]&&Date.now()<end)await new Promise(r=>setTimeout(r,10))
      assert.deepEqual(reads[n]?.q,expected,name+' read '+n)
    }
    async function send(n,payload,status=200){
      const settled=await p.evaluate(()=>window.__rosterSettled)
      await reads[n].r.fulfill(status===200?{json:{code:200,data:payload}}:{status,json:{code:status,message:payload}})
      await p.waitForFunction(v=>window.__rosterSettled>v,settled)
    }
    // Finite wait for Vue's queued updates, not a real-time delay tied to the debounce.
    async function painted(){
      await p.evaluate(()=>{window.__rosterPaint=false;requestAnimationFrame(()=>{window.__rosterPaint=true})})
      await p.waitForFunction(()=>window.__rosterPaint,undefined,{timeout:5000,polling:20})
    }
    await p.goto(origin+'/teacher/courses/51/students',{waitUntil:'domcontentloaded'})
    await waitRead(0,query); await send(0,data('Common beta seed',41)); await row('Common beta seed').waitFor()
    assert.equal(await total(),'41')
    const old=name==='page'||name==='aba'?{...query,search:'common'}:{...query,page:'2'}
    if(old.search)await input.fill('common')
    else {await next.focus();await next.press('Enter')}
    await waitRead(1,old)
    await p.evaluate(()=>{window.__hold=true})
    let active={...query}
    if(name==='page'){
      await next.focus();await next.press('Enter');active={...old,page:'2'}
    }else if(name in menu){
      const [trigger,option,k,v]=menu[name]
      await main.getByRole('button',{name:trigger,exact:true}).click()
      await p.locator('.ui-popover-menu').getByRole('button',{name:option,exact:true}).click()
      active[k]=v
    }else{
      await input.fill('common beta');active.search='common beta'
      if(name==='aba'){await input.fill('common');active.search='common'}
    }
    await p.waitForFunction(()=>window.__pending()===1)
    assert.equal(reads.length,2)
    const failure=name==='stale-error', obsolete='Synthetic obsolete roster error'
    await send(1, failure?obsolete:data('Common beta stale',97), failure?503:200); await painted()
    const want=after||failure?'Common beta seed':'Common beta stale'
    await row(want).waitFor()
    const gapTotal=await total(), gapPage=await main.locator('.pg-current').innerText()
    assert.equal(gapTotal,after||failure?'41':'97')
    assert.equal(gapPage,active.page)
    const toast=p.getByText(obsolete,{exact:true})
    if(failure&&!after)await toast.first().waitFor()
    else assert.equal(await toast.count(),0)
    assert.equal(reads.length,2,'no new request in the frozen debounce window')
    assert.equal(await p.evaluate(()=>window.__flush()),1);await waitRead(2,active)
    if(name==='current-error'){
      const current='Synthetic current roster error'
      await send(2,current,503);await p.getByText(current,{exact:true}).first().waitFor()
      await input.fill('common');await p.waitForFunction(()=>window.__pending()===1)
      assert.equal(await p.evaluate(()=>window.__flush()),1);await waitRead(3,{...query,search:'common'})
      await send(3,data('',0));await row(want).waitFor({state:'detached'})
      assert.equal(await total(),'0')
    }else{
      await send(2,data('Common beta latest',42));await row('Common beta latest').waitFor();assert.equal(await total(),'42')
    }
    await p.waitForLoadState('networkidle')
    assert.equal(reads.length,name==='current-error'?4:3)
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[])
    assert(!calls.some(k=>/export|download/i.test(k)))
    console.log(mode,name,JSON.stringify({gapRow:want,gapTotal,gapPage,queries:reads.map(e=>e.q),calls:calls.sort(),writes,errors}))
  } finally {await p.close()}
}
;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
  const scenarios=process.argv.includes('--smoke')?['search','stale-error']:['search','stale-error','page','size','progress','grade','activity','sort','aba','current-error']
  try {for(const s of scenarios)await scenario(browser,s)} finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
