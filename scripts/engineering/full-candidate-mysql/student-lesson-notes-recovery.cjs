// Loopback only. node student-lesson-notes-recovery.cjs DIST before|after [--smoke]
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [distArg, mode] = process.argv.slice(2)
assert(distArg && ['before', 'after'].includes(mode))
const before = mode === 'before', dist = path.resolve(distArg), origin = 'http://127.0.0.1:39891'
const lessonPath = '/student/lessons/701', notePath = '/api/lessons/701/notes'
const saved = 'Original fixture note', revised = 'Revised fixture note'
const course = {id:101, title:'Fixture course'}, row = {id:701, courseId:101, title:'Fixture lesson', content:'Fixture lesson content'}
const parts = new Map([
  ['/api/lessons/701',row], ['/api/students/lessons/701',{progress:{progress:100}}],
  ['/api/lessons/701/materials',[]], ['/api/lessons/course/101',[row]],
  ['/api/courses/101',course], ['/api/lessons/course/101/student-progress',[{lessonId:701,progress:100}]],
  ['/api/assignments',{items:[{id:813,title:'Fixture assignment',status:'published',lessonId:701}]}]
])
function latch(){let resolve; const promise=new Promise(r=>resolve=r);return {resolve,promise}}
async function test(browser,{name,sequence,en=false,edit=false,hold=false,leave=false}) {
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}})
  const arrived=latch(),release=latch(),answered=latch(),reads=[],writes=[],errors=[],foreign=[],tails=[]
  page.setDefaultTimeout(12000)
  const initial = sequence.at(-1) === 'blank' ? '' : saved
  let stored = initial
  const retry=en?'Retry':'重试', info=en?'Could not load your notes. Retry before editing.':'未能读取你的笔记，请重试后再编辑。'
  const missing = Symbol('not a string')
  const decoded = key => key === 'text' ? saved : key === 'blank' ? '' : missing
  const shape = key => key==='malformed' ? {} : key==='numeric' ? {notes:0} : {notes:decoded(key)}
  await page.addInitScript(({origin,en})=>{if(location.origin===origin){localStorage.setItem('token','fixture-only');localStorage.setItem('locale',en?'en-US':'zh-CN')}},{origin,en})
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url()),p=u.pathname
    if(u.origin!==origin){foreign.push(u.origin);return route.abort()}
    const ok=data=>route.fulfill({json:{code:200,data}})
    if(req.method()!=='GET'){
      writes.push({method:req.method(),path:p,body:req.postDataJSON()})
      if(req.method()==='POST'&&p===notePath){stored=req.postDataJSON().notes;return ok(null)}
      return route.abort()
    }
    if(!p.startsWith('/api/')){
      const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
      return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
    }
    if(p===notePath){
      const i=reads.length, key=sequence[i]
      reads.push(p+u.search)
      if(hold && i===1){arrived.resolve();await release.promise}
      try {
        if(key==='network')return await route.abort('connectionreset')
        if(key==='503'||key===undefined)return await route.fulfill({status:503,json:{code:503,message:'fixture unavailable',data:null}})
        return await ok(shape(key))
      }finally{if(hold&&i===1)answered.resolve()}
    }
    if(parts.has(p)){tails.push(p);return ok(parts.get(p))}
    if(p==='/api/users/profile')return ok({id:12,username:'FixtureStudent',role:'STUDENT'})
    if(p==='/api/students/my-courses/paged')return ok({items:[course],total:1})
    return ok(/unread.*count/i.test(p)?0:[])
  })
  try{
    await page.goto(origin+lessonPath,{waitUntil:'domcontentloaded'})
    await page.getByText('Fixture assignment',{exact:true}).waitFor()
    // Scope the controls to the note card, not other Save buttons or notification toasts.
    const section=page.locator('main h4').filter({hasText:en?/notes?/i:/笔记/}).locator('..')
    const field=section.locator('textarea'), save=section.getByRole('button',{name:en?'Save':'保存',exact:true})
    const again=section.getByRole('button',{name:retry,exact:true})
    let n=0,canEdit=false
    while(n<sequence.length){
      const key=sequence[n++],value=decoded(key)
      if(hold && n===2) {
        await arrived.promise;await again.waitFor();assert(await again.isDisabled());assert.equal(await field.count(),0)
        if(leave){await page.locator('nav a[href="/student/courses"]').last().click();await page.waitForURL(origin+'/student/courses');await page.getByRole('heading',{name:course.title,exact:true}).waitFor()}
        release.resolve();await answered.promise;if(leave)break
      }
      if(value!==missing||before){
        await field.waitFor();assert.equal(await field.inputValue(),value===missing?'':value)
        assert(await save.isEnabled());canEdit=true;break
      }
      await section.getByText(info,{exact:true}).waitFor()
      assert.equal(await field.count(),0);assert.equal(await save.count(),0)
      assert.deepEqual(writes,[]);assert.equal(stored,initial)
      const next=page.waitForRequest(req=>req.method()==='GET'&&new URL(req.url()).pathname===notePath)
      await again.click();await next
    }
    if(edit && canEdit){
      assert.equal(stored,initial)
      await field.fill('  '+revised+'  ')
      const done=page.waitForResponse(resp=>resp.request().method()==='POST'&& new URL(resp.url()).pathname===notePath)
      await save.click();assert.equal((await done).status(),200);assert.equal(stored,revised)
      assert.deepEqual(writes,[{method:'POST',path:notePath,body:{notes:revised}}])
    }else assert.deepEqual(writes,[])
    assert.deepEqual(tails,[...parts.keys()]);assert.deepEqual(reads,Array(n).fill(notePath))
    assert.deepEqual(errors,[]);assert.deepEqual(foreign,[])
    console.log('PASS',name,'notes GETs:',n,'simulated saves:',writes.length)
  }finally{release.resolve();await page.close()}
}
;(async()=>{
  const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
  const b=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  const cases=[
    {name:'two failures then original restored before editing',sequence:['503','503','text'],edit:true},
    {name:'legitimate blank note is editable',sequence:['blank'],edit:true},
    {name:'successful read / exact save payload',sequence:['text'],edit:true},
    {name:'malformed payload is not an empty notebook',sequence:['malformed','text'],en:true},
    {name:'numeric value is not a blank note',sequence:['numeric','blank']},
    {name:'network error / pending retry',sequence:['network','text'],hold:true,en:true},
    {name:'navigate away during retry without further writes',sequence:['503','text'],hold:true,leave:true}
  ]
  try{const list=process.argv.includes('--smoke')?cases.slice(0,2):cases;for(const c of list)await test(b,c);console.log('TOTAL',list.length,'Chromium',b.version(),mode)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
