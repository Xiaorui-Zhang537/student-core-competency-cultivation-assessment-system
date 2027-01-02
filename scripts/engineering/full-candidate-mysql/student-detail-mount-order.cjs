// Real built routes, isolated synthetic reads. No server, student data or writes.
// Usage: node student-detail-mount-order.cjs DIST before|after [case ...]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert.ok(['before','after'].includes(mode))
const origin = 'http://127.0.0.1:39853'
const cases = {
  'teacher-profile': ['teacher','profile',false],
  'admin-profile': ['admin','profile',false],
  'admin-course-profile': ['admin-course','profile',false],
  'teacher-profile-error': ['teacher','profile',true],
  'teacher-fallback': ['teacher','fallback',false],
  'teacher-fallback-error': ['teacher','fallback',true],
}
function gate() { let open; return {wait:new Promise(r => {open = r}),open} }
async function run(browser,label) {
  const [variant,stage,fail] = cases[label]
  const admin = variant !== 'teacher', role = admin ? 'admin' : 'teacher'
  const detail = id => (variant === 'admin-course' ? '/admin/courses/7/students/' : '/'+role+'/students/')+id+'?courseId=7'
  const ctx = await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}})
  const page = await ctx.newPage()
  page.setDefaultTimeout(20000)
  const errors = [], writes = [], calls = []
  const held = gate(), requested = gate()
  let phase = 'old', heldKey
  const profilePath = id => admin ? '/api/admin/people/students/'+id : '/api/teachers/students/'+id
  const fallbackPath = id => '/api/users/'+id+'/profile'
  const coursesPath = id => '/api/teachers/students/'+id+'/courses'
  const gradesPath = id => '/api/grades/student/'+id+'/page'
  const scopedPaths = [42,43].flatMap(id=>[profilePath(id),fallbackPath(id),coursesPath(id),gradesPath(id)])
  try {
    page.on('pageerror', e=>errors.push(e.message))
    await page.addInitScript(()=>{
      localStorage.setItem('token','fixture-token'); localStorage.setItem('locale','en-US')
      window.EventSource = class { addEventListener() {} close() {} }
    })
    await page.routeWebSocket('**/*', ws=>ws.close())
    await page.route('**/*', async rt=>{
      const req = rt.request(), u = new URL(req.url()), k = u.pathname
      if (req.method() !== 'GET') {writes.push([req.method(),k]); return rt.abort()}
      if (u.origin !== origin) return rt.abort()
      if (!k.startsWith('/api/')) {
        const f = path.resolve(dist,path.extname(k) ? '.'+k : 'index.html')
        return f.startsWith(dist+path.sep) && fs.existsSync(f) ? rt.fulfill({path:f}) : rt.abort()
      }
      const at = phase
      calls.push([at,k,u.search])
      if (!heldKey && at === 'old' && k === (stage === 'profile' ? profilePath(42) : fallbackPath(42))) {
        heldKey = k; requested.open(); await held.wait
        if (fail) return rt.fulfill({status:503,json:{message:'Retired synthetic read'}})
      }
      const ok = data => rt.fulfill({json:{code:200,data}})
      if (k === '/api/users/profile') return ok({id:9,username:'Fixture',role:role.toUpperCase()})
      for (const id of [42,43]) {
        const name = 'Learner '+id+' '+at
        const courses = [7,8].map(n=>({id:String(n),title:'Course '+n+' '+id+' '+at,progress:61}))
        const student = {id,nickname:name,mbti:id===43?'ENTP':''}
        const recentEvents = [{eventType:'lesson',title:'Activity '+id+' '+at,courseId:7,occurredAt:'2026-05-01T10:00:00'}]
        if (k === profilePath(id)) return ok(admin ? {student,courses,recentEvents} : student)
        if (k === fallbackPath(id)) return ok({id,mbti:'INTJ'})
        if (k === coursesPath(id)) return ok(courses)
        if (k === '/api/teachers/students/'+id+'/activity') return ok({recentEvents})
        if (k === gradesPath(id)) return ok({items:[{id:1,assignmentTitle:'Grade '+id+' '+at,score:80,
          courseId:7,gradedAt:'2026-05-01T09:00:00'}],total:1})
      }
      if (k.endsWith('/ability/radar')) return ok({dimensions:['A','B','C'],studentScores:[22,30,48],classAvgScores:[20,30,50]})
      return ok(/unread.*count/i.test(k)?0:k.endsWith('/history')?{items:[],total:0}:{})
    })
    const shown = t => page.getByText(t,{exact:true}).first().waitFor()
    const next = to => page.evaluate(t=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(t),to)
    const settle = () => page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    async function detailReady(id,label) {
      await shown('Learner '+id+' '+label)
      await shown('Grade '+id+' '+label)
      await shown('Activity '+id+' '+label)
      await shown('MBTI · '+(id===43?'ENTP':'INTJ'))
      const current = admin ? 'Course 7 '+id+' '+label : 'All courses'
      const picker = page.getByRole('main').getByRole('button',{name:current,exact:true}).first()
      await picker.evaluate(el=>el.click())
      const other = page.locator('.ui-popover-menu').getByRole('button',{name:'Course 8 '+id+' '+label,exact:true})
      await other.waitFor()
      await picker.evaluate(el=>el.click())
      await other.waitFor({state:'hidden'})
    }
    await page.goto(origin+detail(42),{waitUntil:'domcontentloaded'})
    // Fail fast if the expected pending callback was never reached.
    let timer
    try { await Promise.race([requested.wait,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Missing pending '+stage)),20000)})]) }
    finally { clearTimeout(timer) }
    phase='middle'
    await next(detail(43)); await detailReady(43,'middle')
    phase='return'
    const pop = page.waitForURL(origin+detail(42))
    await page.goBack({waitUntil:'commit'}); await pop
    await detailReady(42,'return')
    // This history change alone must not remount the detail or re-read profile/course/grades.
    phase='query'
    await next(detail(42)+'&courseTitle=Fixture'); await settle()
    assert.deepEqual(calls.filter(([a,k])=>a==='query' && scopedPaths.includes(k)),[])
    const finished = page.waitForResponse(r=>new URL(r.url()).pathname===heldKey)
    phase='late'; held.open(); await (await finished).finished()
    await settle(); await page.waitForLoadState('networkidle')
    const late = calls.filter(([a,k,q])=>a==='late' && (scopedPaths.includes(k) ||
      k.includes('/students/') || new URLSearchParams(q).has('studentId'))).map(([,k])=>k)
    const expected = mode==='after'?[]:
      stage==='profile'&&!fail?(admin?[fallbackPath(42)]:[fallbackPath(42),coursesPath(42)]):
      admin?[]:[coursesPath(42)]
    assert.deepEqual(late,expected)
    for (const [visit,id] of [['middle',43],['return',42]]) {
      const count = k=>calls.filter(([a,path])=>a===visit && path===k).length
      assert.equal(count(profilePath(id)),admin?2:1,visit+' profile/aggregate')
      assert.equal(count(fallbackPath(id)),id===42?1:0,visit+' fallback')
      assert.equal(count(coursesPath(id)),admin?0:1,visit+' courses')
      assert.equal(count(gradesPath(id)),1,visit+' grades')
    }
    await shown('Learner 42 return'); await shown('Grade 42 return'); await shown('Activity 42 return')
    assert.equal(await page.getByText('Retired synthetic read',{exact:true}).count(),0)
    if (!admin) {
      if (mode==='after') assert.ok(await page.evaluate(()=>window.__studentDetailProfile===undefined),'raw profile must not be published globally')
      else assert.equal(await page.evaluate(()=>window.__studentDetailProfile?.data?.nickname),
        stage==='profile'&&!fail?'Learner 42 old':'Learner 42 return')
    }
    assert.deepEqual(errors,[]); assert.deepEqual(writes,[])
    console.log(JSON.stringify({mode,label,late,identity:'42→43→42',queryRemount:false,writes:0}))
  } catch(e) {
    console.error({mode,label,phase,heldKey,url:page.url(),calls,errors,main:(await page.locator('main').allTextContents()).join(' ').slice(0,750)})
    throw e
  } finally {held.open(); await ctx.close()}
}
;(async()=>{
  const b = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE})
  try {for(const label of process.argv.slice(4).length?process.argv.slice(4):Object.keys(cases)) await run(b,label)}
  finally {await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
