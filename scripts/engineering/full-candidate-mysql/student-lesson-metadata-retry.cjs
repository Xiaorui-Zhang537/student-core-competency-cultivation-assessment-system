// Loopback only: node student-lesson-metadata-retry.cjs DIST before|after [--smoke]
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [distArg, mode] = process.argv.slice(2)
assert(distArg && ['before', 'after'].includes(mode))
const dist = path.resolve(distArg), before = mode === 'before'
const origin = 'http://127.0.0.1:39891', lesson = '/student/lessons/701', courses = '/student/courses'
const meta = '/api/lessons/701', course = {id:101, title:'Synthetic course'}
const row = {id:701, courseId:101, title:'Synthetic lesson', content:'Fixture lesson content', orderIndex:1}
const task = 'Fixture lesson assignment', note = 'Fixture lesson notes'
const valid = new Map([
  ['/api/students/lessons/701',{progress:{progress:100}}],
  [meta+'/notes',{notes:note}], [meta+'/materials',[]], ['/api/lessons/course/101',[row]],
  ['/api/courses/101',course], ['/api/lessons/course/101/student-progress',[{lessonId:701,progress:100}]],
  ['/api/assignments',{items:[{id:813,title:task,status:'published',lessonId:701}]}]
])
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
async function exercise(browser,{name,statuses,locale='zh-CN',leave=false}) {
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1280,height:900},reducedMotion:'reduce'})
  page.setDefaultTimeout(15000)
  const seen=deferred(), release=deferred(), ended=deferred()
  const reads=[], tails=[], errors=[], writes=[], foreign=[]
  const en=locale==='en-US'
  const text = en?['Could not load this lesson.','Retry','Course Not Found','Back to Courses']:['暂时无法加载这节课。','重试','课程不存在','返回课程列表']
  page.on('pageerror', e=>errors.push(e.message))
  await page.addInitScript(({origin,locale})=>{if(location.origin===origin){localStorage.setItem('token','fixture-only');localStorage.setItem('locale',locale)}},{origin,locale})
  await page.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url()),p=u.pathname
    if(u.origin!==origin){foreign.push(u.origin);return r.abort()}
    if(req.method()!=='GET'){writes.push(req.method()+' '+p);return r.abort()}
    if(!p.startsWith('/api/')){
      const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
      return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
    }
    const ok=data=>r.fulfill({json:{code:200,data}})
    if(p===meta){
      const value=statuses[reads.length];reads.push(value)
      assert.notEqual(value,undefined,'unexpected extra lesson metadata call')
      if(leave && reads.length===statuses.length){seen.resolve();await release.promise}
      try {
        if(value===0)return await r.abort('connectionreset')
        if(value!==200)return await r.fulfill({status:value,json:{code:value===400?1600:value,message:'Fixture error',data:null}})
        return await ok(row)
      } finally {if(leave && reads.length===statuses.length)ended.resolve()}
    }
    if(valid.has(p)){
      tails.push(p)
      if(p==='/api/assignments'){assert.equal(u.searchParams.get('courseId'),'101');assert.equal(u.searchParams.get('size'),'200')}
      return ok(valid.get(p))
    }
    if(p==='/api/users/profile')return ok({id:12,username:'SyntheticStudent',role:'STUDENT'})
    if(p==='/api/students/my-courses/paged')return ok({items:[course],total:1})
    return ok(/unread.*count/i.test(p)?0:[])
  })
  const panel=page.locator('main [role="alert"]').filter({has:page.locator('button')})
  async function checkMissing(){await panel.getByRole('heading',{name:text[2],exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:text[1],exact:true}).count(),0);await panel.getByRole('button',{name:text[3],exact:true}).click();await page.waitForURL(origin+courses);await page.getByRole('heading',{name:course.title,exact:true}).waitFor()}
  try {
    await page.goto(origin+lesson,{waitUntil:'domcontentloaded'})
    let n=0, succeeded=false
    while(n<statuses.length){
      const value=statuses[n++]
      if(leave && n===statuses.length){
        await Promise.race([seen.promise,page.waitForTimeout(14000).then(()=>{throw Error('held lesson read not reached')})])
        await page.locator('nav a[href="'+courses+'"]').last().click()
        await page.waitForURL(origin+courses);await page.getByRole('heading',{name:course.title,exact:true}).waitFor()
        release.resolve();await ended.promise
        break
      }
      if(value===200){
        await page.getByText(row.content,{exact:true}).waitFor();await page.getByText(task,{exact:true}).waitFor()
        assert.equal(await page.locator('textarea').first().inputValue(),note);assert.equal(page.url(),origin+lesson)
        succeeded=true;break
      }
      if(before || value===404 || value===400){await checkMissing();break}
      await panel.getByRole('heading',{name:text[0],exact:true}).waitFor()
      assert.equal(await panel.getByRole('button',{name:text[3],exact:true}).count(),0)
      assert.deepEqual(tails,[]);assert.equal(page.url(),origin+lesson)
      await panel.getByRole('button',{name:text[1],exact:true}).click()
    }
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    assert.deepEqual(reads,statuses.slice(0,n))
    assert.deepEqual(tails,succeeded?[...valid.keys()]:[])
    assert.deepEqual(writes,[]);assert.deepEqual(foreign,[])
    if(!before || statuses[0]===200)assert.deepEqual(errors,[])
    else assert.equal(errors.length,1,'initial rejected metadata promise on baseline')
    console.log('PASS',name,'| metadata:',JSON.stringify(reads),'downstream:',tails.length,'pageerrors:',errors.length,'writes:0')
  } finally {release.resolve();await page.close()}
}
async function main(){
  const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  const all=[
    {name:'two 503 responses, then successful lesson',statuses:[503,503,200]},
    {name:'server missing lesson (400 / 1600) goes back',statuses:[400]},
    {name:'success first time; saved progress, note and assignment unchanged',statuses:[200]},
    {name:'English transport failure can recover',statuses:[0,200],locale:'en-US'},
    {name:'404 still goes back',statuses:[404],locale:'en-US'},
    {name:'recovery changes to confirmed missing',statuses:[503,400]},
    {name:'depart while retry is pending; no late lesson reads or updates',statuses:[503,200],leave:true},
    {name:'depart while initial 503 is pending',statuses:[503],leave:true}
  ]
  const cases=process.argv.includes('--smoke')?all.slice(0,2):all
  try{for(const test of cases)await exercise(browser,test);console.log('TOTAL',cases.length,'Chromium',browser.version(),mode)}finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
