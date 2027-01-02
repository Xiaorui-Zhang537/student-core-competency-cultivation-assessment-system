// Real student route, intercepted local-only HTTP. No enrollment, student records or services.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [directory, mode, ...selected] = process.argv.slice(2)
assert(directory && ['before','after'].includes(mode))
const fixed = mode === 'after', dist = path.resolve(directory), origin = 'http://127.0.0.1:39758'
const catalog = '/api/courses', own = '/api/students/my-courses/paged'
const scenarios = ['failed-then-rows','malformed-then-empty','bad-row-wrapped-success','empty','early','revisit']
const pageOf = (items,size) => ({items,page:1,size,total:items.length,totalPages:1})
const rated = [{id:73,title:'Rating fixture',rating:4.6,reviewCount:37,teacherName:'Teacher'},
               {id:74,title:'Unrated fixture',teacherName:'Teacher'}]
const mine = {id:82,title:'My separate course',progress:40,teacherName:'Fixture'}
function latch() { let release; const promise=new Promise(r=>release=r); return {promise,release} }
async function run(browser, scenario) {
  const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:960}})
  const p=await ctx.newPage(), calls=[], errors=[], gate=latch(), early=scenario==='early'
  const en=scenario!=='malformed-then-empty' && scenario!=='revisit', lang=en?'en-US':'zh-CN'
  const loading=en?'Loading the course catalog…':'正在加载课程目录…'
  const failed=en?'Could not load the course catalog':'暂时无法加载课程目录'
  const empty=en?'There are no courses in the catalog.':'课程目录中暂无课程。'
  let n=0
  try {
    p.setDefaultTimeout(9000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.addInitScript(({origin,lang})=>{
      if(location.origin!==origin)return
      localStorage.setItem('token','fixture-only');localStorage.setItem('locale',lang)
      window.EventSource=class{close(){}addEventListener(){}}
      window.catalogStarted=0;window.catalogDone=0
      const open=XMLHttpRequest.prototype.open
      XMLHttpRequest.prototype.open=function(method,url,...args) {
        if(new URL(url,location.href).pathname==='/api/courses'){
          window.catalogStarted++;this.addEventListener('loadend',()=>{window.catalogDone++},{once:true})
        }
        return open.call(this,method,url,...args)
      }
    },{origin,lang})
    await p.routeWebSocket('**/*',w=>w.close())
    await p.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),k=u.pathname
      if(u.origin!==origin || req.method()!=='GET'){errors.push(req.method()+' '+k);return route.abort()}
      if(!k.startsWith('/api/')){
        const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return file.startsWith(dist+path.sep)?route.fulfill({path:file}):route.abort()
      }
      const ok=data=>route.fulfill({json:{code:200,data}})
      if(k==='/api/users/profile')return ok({id:'42',role:'STUDENT',username:'Fixture'})
      if(k==='/api/students/dashboard')return ok({stats:{},recentCourses:[{...mine,title:'Dashboard fixture'}],pendingAssignments:[]})
      if(k===own && u.searchParams.get('size')==='12'){
        calls.push('own');assert.equal(u.searchParams.get('page'),'1')
        if(early)await gate.promise
        return ok(pageOf([mine],12))
      }
      if(k===catalog) {
        calls.push('catalog');const i=++n
        assert.deepEqual([...u.searchParams].sort(),[['page','1'],['size','20']])
        assert.equal(req.headers().authorization,'Bearer fixture-only')
        if(scenario==='failed-then-rows'){
          if(i===1)return route.fulfill({status:503,json:{message:'fixture unavailable'}})
          if(i===2){await gate.promise;return route.fulfill({json:{code:409,data:null,message:'fixture declined'}})}
        }
        if(scenario==='malformed-then-empty'){
          if(i===1)return ok({items:{not:'an array'}})
          if(i===2)return ok(null)
          return ok(pageOf([],20))
        }
        if(scenario==='bad-row-wrapped-success')return ok(i===1?pageOf([{id:92}],20):{data:pageOf(rated,20)})
        if(scenario==='empty')return ok(pageOf([],20))
        if(scenario==='revisit' && i===1){await gate.promise;return ok(pageOf([{id:91,title:'Old catalog entry'}],20))}
        return ok(pageOf(rated,20))
      }
      return ok(/unread.*count/i.test(k)?0:k.endsWith('/paged')?pageOf([],12):[])
    })
    const modal=p.locator('.modal-shell').filter({has:p.getByRole('heading',{name:en?'Course Store':'课程商店',exact:true})})
    const retry=modal.getByRole('button',{name:en?'Retry':'重试',exact:true})
    const browse=()=>p.getByRole('button',{name:en?'Browse Courses':'浏览课程',exact:true}).click()
    const close=()=>modal.getByRole('button',{name:en?'Close':'关闭',exact:true}).click()
    const status=(s)=>modal.getByText(s,{exact:true})
    const done=async count=>{
      await p.waitForFunction(n=>window.catalogDone===n,count)
      await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    }
    const cards=modal.locator('.course-store-card')
    const readRows=async()=>{
      const row=cards.filter({has:p.getByRole('heading',{name:'Rating fixture',exact:true})})
      await row.waitFor()
      assert.equal(await cards.count(),2)
      assert.match(await row.innerText(),en?/4\.6\s*\(37 ratings\)/:/4\.6\s*\(37 份评分\)/)
      const absent=cards.filter({has:p.getByRole('heading',{name:'Unrated fixture',exact:true})})
      assert.match(await absent.innerText(),en?/0\.0\s*\(0 ratings\)/:/0\.0\s*\(0 份评分\)/)
    }
    await p.goto(origin+'/student/courses',{waitUntil:'domcontentloaded'})
    if(early){
      await browse()
      if(fixed)await status(loading).waitFor()
      else assert.equal(await status(loading).count(),0)
      assert.deepEqual(calls,['own']);gate.release()
      await done(1);await readRows()
    } else if(scenario==='revisit'){
      await p.waitForFunction(()=>window.catalogStarted===1)
      await p.getByRole('button',{name:/^(工作台|仪表盘)$/}).first().click()
      await p.waitForURL('**/student/dashboard');await p.getByRole('heading',{name:'Dashboard fixture',exact:true}).waitFor()
      await p.getByRole('button',{name:'我的课程',exact:true}).first().click()
      await p.waitForURL('**/student/courses');await done(1);await browse();await readRows()
      gate.release();await done(2)
      if(fixed)await readRows()
      else await cards.filter({hasText:'Old catalog entry'}).waitFor()
      assert.deepEqual(calls,['own','catalog','own','catalog'])
    } else {
      await done(1);await browse();await modal.waitFor()
      if(scenario==='empty'){
        if(fixed)await status(empty).waitFor()
        else assert.equal(await status(empty).count(),0)
        assert.equal(await cards.count(),0);assert.equal(await retry.count(),0)
      } else if(scenario==='bad-row-wrapped-success'){
        if(fixed){
          await status(failed).waitFor();assert.equal(await cards.count(),0)
          await retry.click();await done(2);await readRows();assert.deepEqual(calls,['own','catalog','catalog'])
        }else{
          assert.equal(await retry.count(),0);assert.equal(await cards.count(),1)
          assert.equal(await cards.locator('h4').innerText(),'')
        }
      } else if(!fixed){
        assert.equal(await retry.count(),0);assert.equal(await status(failed).count(),0)
        // A malformed object can even render phantom course cards in the uncorrected view.
        if(scenario==='failed-then-rows')assert.equal(await cards.count(),0)
      } else {
        await status(failed).waitFor();assert.equal(await cards.count(),0)
        await close();await browse();await status(failed).waitFor();assert.equal(n,1)
        await retry.evaluate(b=>{b.click();b.click()})
        if(scenario==='failed-then-rows'){
          await status(loading).waitFor();assert.equal(await retry.count(),0)
          await close();await browse();await status(loading).waitFor()
          gate.release()
        }
        await done(2);await status(failed).waitFor();await retry.click();await done(3)
        if(scenario==='failed-then-rows')await readRows()
        else await status(empty).waitFor()
        await close();await browse()
        if(scenario==='failed-then-rows')await readRows()
        else await status(empty).waitFor()
        assert.deepEqual(calls,['own','catalog','catalog','catalog'])
      }
    }
    if(scenario!=='revisit' && !(fixed && ['failed-then-rows','malformed-then-empty','bad-row-wrapped-success'].includes(scenario)))
      assert.deepEqual(calls,['own','catalog'])
    await p.getByRole('heading',{name:mine.title,exact:true}).waitFor()
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode,scenario,locale:lang,calls,visibleRows:await cards.count()}))
  } finally {gate.release();await ctx.close()}
}
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 try{for(const s of selected.length?selected:scenarios){assert(scenarios.includes(s));await run(browser,s)}}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
