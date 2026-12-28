// Exercise the compiled route with isolated, read-only synthetic fixtures.
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [directory, mode, ...only] = process.argv.slice(2)
assert(directory && ['before','after'].includes(mode))
const dist = path.resolve(directory), origin = 'http://127.0.0.1:39568', fixed = mode === 'after'
const cases = ['goals','dimensions','switch','goal503','create','edit','empty','leave','enrollment']
const foreground = ['grade500','assignments','radar','insights']
const final = ['grade1000','latest']
const actual = ['86','73%','17','4'], initial = ['0','0%','0','0']
async function run(browser, name) {
  assert(cases.includes(name))
  const held = ['dimensions','create','edit'].includes(name) ? 'dimensions' : name === 'enrollment' ? 'mine1000' : 'goals'
  let release
  const gate = new Promise(r => { release = r })
  const calls = [], errors = [], count = key => calls.filter(v => v === key).length
  const ctx = await browser.newContext({serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1360,height:900}})
  const p = await ctx.newPage()
  p.setDefaultTimeout(20000)
  p.on('pageerror', e => errors.push(e.message))
  await p.addInitScript(o => {
    if(location.origin !== o) return
    localStorage.setItem('token','fixture'); localStorage.setItem('locale','en-US')
    window.EventSource = class { close() {} addEventListener() {} }
    window.__focus = 0; window.__done = []
    const scroll = Element.prototype.scrollIntoView, send = XMLHttpRequest.prototype.send
    Element.prototype.scrollIntoView = function(...args) {
      if(args[0]?.behavior === 'auto' && this.classList.contains('perf-section--medium') && this.textContent.includes('Ability Goals')) ++window.__focus
      return scroll.apply(this,args)
    }
    XMLHttpRequest.prototype.send = function(...args) {
      this.addEventListener('loadend', () => {
        const k = this.getResponseHeader('X-Fixture-Key')
        if(k) setTimeout(() => window.__done.push(k),0)
      },{once:true})
      return send.apply(this,args)
    }
  }, origin)
  const until = async (f,label) => {
    const end = Date.now()+20000
    while(!f()) { assert(Date.now()<end,label); await new Promise(r=>setTimeout(r,50)) }
  }
  const done = k => p.waitForFunction(k=>window.__done.includes(k),k,{polling:50})
  const goal = {id:41,dimensionId:1,dimensionName:'Knowledge',title:'Fixture goal',description:'Review weekly',status:'active',targetScore:4,priority:'medium'}
  await p.routeWebSocket('**/*', ws=>ws.close())
  await p.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url()),k=u.pathname,ins=k==='/api/ability/student/dimension-insights'
    if(u.origin!==origin || req.method()!==(ins?'POST':'GET')) { errors.push(req.method()+' '+u.origin+k);return route.abort() }
    if(!k.startsWith('/api/')) {
      const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
      return f.startsWith(dist+path.sep)?route.fulfill({path:f}):route.abort()
    }
    const ok=(data,key)=>route.fulfill({headers:key?{'X-Fixture-Key':key}:{},json:{code:200,data}})
    if(k==='/api/users/profile')return ok({id:12,role:'STUDENT',username:'Fixture'})
    const size=u.searchParams.get('size')
    const pre=k==='/api/ability/dimensions'?'dimensions':k==='/api/ability/student/goals'?'goals':k==='/api/students/my-courses/paged'?'mine'+size:null
    if(pre) {
      calls.push(pre)
      const n=count(pre)
      if(pre===held && (n===1 || held==='mine1000')) await gate
      if(name==='goal503' && pre==='goals' && n===1)return route.fulfill({status:503,headers:{'X-Fixture-Key':pre},json:{code:503,message:'Goal fixture unavailable'}})
      return ok(pre==='dimensions'?[{id:1,name:'Knowledge'}]:pre==='goals'?[goal]:{items:name==='empty'?[]:[101,102].map(id=>({id,title:'Course '+id}))},pre+n)
    }
    if(k==='/api/students/analysis') { calls.push('summary');return ok({kpi:{avgScore:86,completionRate:73,studyHours:17,activeDays:4}},'summary') }
    const id=String(ins?req.postDataJSON().courseId:u.searchParams.get('courseId'))
    const q=k.endsWith('/grades/student/12/page')?'grade'+size:k==='/api/assignments'?'assignments':k==='/api/ability/student/radar'?'radar':ins?'insights':k.endsWith('/report/latest-by-context')?'latest':null
    if(!q) return ok(/unread.*count/i.test(k)?0:[])
    assert(['101','102'].includes(id)); const key=q+':'+id;calls.push(key)
    if(ins)assert.deepEqual(req.postDataJSON(),{courseId:id,includeClassAvg:'both'})
    if(q==='assignments'||q.startsWith('grade')){assert.equal(u.searchParams.get('page'),'1');assert.equal(size,q==='grade500'?'500':'1000')}
    return ok(q.startsWith('grade')?{items:[{assignmentId:Number(id)+500,score:74,feedback:'Teacher feedback '+id,gradedAt:'2026-12-10'}]}:
      q==='assignments'?{items:[{id:Number(id)+500,title:'Work '+id}]}:q==='radar'?{dimensions:['Radar '+id],studentScores:[78],classAvgScores:[69]}:
      ins?{items:[{name:'Dimension '+id,analysis:'Analysis '+id,suggestion:'Check evidence'}]}:{courseId:id,recommendations:'Report '+id}, key)
  })
  const kpis=p.locator('.perf-section--small').first().locator('.text-3xl')
  const expectKpis=async list=>{await kpis.first().waitFor();assert.deepEqual((await kpis.allTextContents()).map(x=>x.trim()),list)}
  const expectOverview=async id=>{
    await done('summary');await expectKpis(actual)
    if(id) {
      for(const k of foreground)await done(k+':'+id)
      await p.locator('.collapse-title').getByText('Radar '+id,{exact:true}).first().waitFor({state:'attached'})
      await p.locator('.collapse-content').getByText('Analysis '+id,{exact:true}).waitFor({state:'attached'})
    }
  }
  try {
    await p.goto(origin+'/student/analysis?section=goals',{waitUntil:'domcontentloaded'})
    await until(()=>count(held)>=1,'missing initial gate '+held)
    if(held!=='mine1000') await done('mine10001')
    if(held!=='goals') await done('goals1')
    if(held!=='dimensions') await done('dimensions1')
    if(fixed&&held!=='mine1000')await expectOverview(name==='empty'?null:'101')
    else {
      await expectKpis(initial)
      assert.equal(count('summary'),0)
      for(const k of foreground)assert.equal(count(k+':101'),0,k)
    }
    if(held==='goals'){
      await p.getByText('Loading analytics...', {exact:true}).first().waitFor()
      assert.equal(await p.getByText('No goals yet.',{exact:false}).count(),0)
    }
    assert.equal(await p.evaluate(()=>window.__focus),0)
    for(const k of final)assert.equal(count(k+':101'),0,k)
    if(['create','edit'].includes(name)){
      await p.getByRole('button',{name:name==='create'?'New Goal':'Edit Goal',exact:true}).click()
      await done('dimensions2')
      await p.getByRole('button',{name:'Save Goal',exact:true}).waitFor()
      assert.equal(await p.getByPlaceholder('For example: Raise Learning Ability to 4.5').inputValue(),name==='edit'?'Fixture goal':'')
      await p.getByRole('button',{name:'Cancel',exact:true}).click()
    }
    if(name==='switch'){
      await p.locator('button.ui-pill--select').first().click()
      await p.locator('.ui-popover-menu').getByRole('button',{name:'Course 102',exact:true}).click()
      await done('insights:102')
    }
    if(name==='leave'){
      await p.getByRole('button',{name:'My Courses',exact:true}).first().press('Enter')
      await p.waitForURL('**/student/courses')
    }
    release()
    await done(name==='goal503'?'goals':held+'1')
    if(name==='leave'){
      for(const k of final)assert.equal(count(k+':101'),0,k)
      assert.equal(await p.evaluate(()=>window.__focus),0)
    }else{
      const current=name==='empty'?null:name==='switch'?'102':'101'
      await expectOverview(current)
      await p.waitForFunction(()=>window.__focus===1,null,{polling:50})
      if(name==='goal503'){
        const err=p.locator('div.border-rose-200').filter({hasText:'Goal fixture unavailable'})
        await err.getByRole('button',{name:'Retry',exact:true}).click()
        await done('goals2')
      }
      await p.getByText('Fixture goal',{exact:true}).waitFor({state:'attached'})
      if(current){
        await done('latest:'+current)
        await p.locator('.perf-section--large').last().scrollIntoViewIfNeeded()
        await p.getByText('Report '+current,{exact:true}).waitFor({state:'attached'})
      }
      assert.equal(count('summary'),1)
      for(const id of ['101','102']) for(const k of [...foreground,...final]){
        let n=id===current?1:0
        if(name==='switch'&&id==='101'&&foreground.includes(k))n=fixed?1:0
        if(name==='switch'&&id==='102'&&!fixed&&['radar','insights'].includes(k))n=2
        assert.equal(count(k+':'+id),n,k+':'+id)
      }
    }
    assert.equal(count('goals'),name==='goal503'?2:1)
    assert.equal(count('dimensions'),['create','edit'].includes(name)?2:1)
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode,name,calls}))
  }catch(err){console.error(JSON.stringify({mode,name,calls,errors}));throw err}
  finally{release();await ctx.close()}
}
;(async()=>{
  const bin=process.env.CHROMIUM_EXECUTABLE?null:(await import('@sparticuz/chromium')).default
  const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||await bin.executablePath(),args:bin?.args||['--no-sandbox','--disable-dev-shm-usage']})
  try{for(const n of only.length?only:cases)await run(b,n)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
