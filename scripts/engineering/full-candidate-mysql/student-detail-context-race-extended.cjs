// Teacher/admin detail route, local built bundle and synthetic reads only.
// Usage: node student-detail-context-race.cjs DIST before|after [teacher|admin ...]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after'
assert.ok(['before', 'after'].includes(mode))
const core = fs.readdirSync(path.join(dist, 'assets')).find(f => /^echartsCore-.*\.js$/.test(f))
assert.ok(core)
const origin = 'http://127.0.0.1:39764'
function gate() { let open; const wait = new Promise(r => { open = r }); return { open, wait } }
async function run(browser, role) {
  assert.ok(['teacher', 'admin'].includes(role))
  const admin = role === 'admin', base = '/' + role + '/students/42'
  const ctx = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: {width: 1440, height: 1000} })
  const p = await ctx.newPage()
  p.setDefaultTimeout(45000)
  const profile = { id: 42, nickname: 'Fixture learner', mbti: 'INTJ' }
  const courses = [7,8].map(id => ({id: String(id), title: 'Course '+id, progress: 42}))
  const radarPath = admin ? '/api/admin/ability/radar' : '/api/teachers/ability/radar'
  const activityPath = admin ? '/api/admin/people/students/42' : '/api/teachers/students/42/activity'
  const gradesPath = '/api/grades/student/42/page'
  const calls = [], errors = [], writes = [], networkFailures = []
  const turns = {
    initial: [10], old7: [17,gate()], old8: [28,gate()], latest7: [37],
    obsoleteError: [40,gate(),true], fresh8: [58], range: [65], currentError: [70,null,true],
    recover: [78], leave: [87,gate()],
  }
  let phase = 'initial'
  const title = label => 'Activity ' + label
  try {
    p.on('pageerror', e => errors.push(e.message))
    p.on('requestfailed', r => networkFailures.push([new URL(r.url()).pathname, r.failure()?.errorText]))
    await p.addInitScript(() => {
      localStorage.setItem('token','fixture-token')
      localStorage.setItem('locale','en-US')
      window.EventSource = class { addEventListener() {} close() {} }
    })
    await p.routeWebSocket('**/*', ws => ws.close())
    await p.route('**/*', async rt => {
      const req = rt.request(), u = new URL(req.url()), key = u.pathname
      if (req.method() !== 'GET') { writes.push([req.method(),key]); return rt.abort() }
      if (u.origin !== origin) return rt.abort()
      if (!key.startsWith('/api/')) {
        const f = path.resolve(dist, path.extname(key) ? '.'+key : 'index.html')
        return f.startsWith(dist+path.sep) ? rt.fulfill({path:f}) : rt.abort()
      }
      const ok = data => rt.fulfill({ json: { code:200, data } })
      if (key === '/api/users/profile') return ok({id:9, username:'Fixture', role:role.toUpperCase()})
      if (['/api/help/articles','/api/help/categories','/api/help/tickets'].includes(key)) return ok([])
      if (key === '/api/teachers/students/42') return ok(profile)
      if (key === '/api/teachers/students/42/courses') return ok(courses)
      if ([radarPath,activityPath,gradesPath].includes(key)) {
        const label = phase, [score, held, fail] = turns[label]
        const scope = u.searchParams.get('courseId')
        const kind = key === radarPath ? 'radar' : key === activityPath ? 'activity' : 'grades'
        calls.push([label,kind,scope])
        const params = Object.fromEntries(u.searchParams)
        if (kind === 'grades') {
          assert.deepEqual(params, {page:'1', size:'10', courseId:scope})
          return ok({items:[{id:1, assignmentTitle:'Grade '+label, score:80, gradedAt:'2026-05-01T09:00:00',
            courseId:Number(scope)}], total:1, page:1, size:10, totalPages:1})
        }
        assert.deepEqual(params, kind === 'radar' ? {studentId:'42', courseId:scope} :
          admin ? {courseId:scope, eventLimit:'8'} : {days:'7', limit:'8'})
        if (held) await held.wait
        if (fail) return rt.fulfill({status:503,json:{message:'Fixture unavailable'}})
        if (kind === 'radar') return ok({dimensions:['A','B','C'],studentScores:[score,24,36],classAvgScores:[42,43,44]})
        const recentEvents = [{eventType:'lesson',title:title(label),courseId:Number(scope||7),occurredAt:'2026-05-01T10:00:00'}]
        if (!admin && label === 'range') return ok({recentLessons:[{lessonTitle:title(label),studiedAt:'2026-05-01T10:00:00'}]})
        return ok(admin ? {student:profile, courses, recentEvents} : {recentEvents})
      }
      return ok(/unread.*count/i.test(key) ? 0 : key.endsWith('/history') ? {items:[],total:0} : {})
    })
    const shown = text => p.getByText(text,{exact:true}).first().waitFor()
    const chart = n => p.waitForFunction(async ({url,n}) => {
      const mod = await import(url), api = Object.values(mod).find(v => typeof v?.getInstanceByDom === 'function')
      const el = document.querySelector('.radar-chart')
      return el && api?.getInstanceByDom(el)?.getOption()?.series?.[0]?.data?.[0]?.value?.[0] === n
    },{url:origin+'/assets/'+core,n})
    const menu = async (from,to) => {
      await p.getByRole('main').getByRole('button',{name:from,exact:true}).first().click()
      await p.locator('.ui-popover-menu').getByRole('button',{name:to,exact:true}).click()
    }
    const blockUntilRead = async (label, expected) => {
      const until = Date.now()+45000
      while (calls.filter(c => c[0] === label).length < expected && Date.now() < until) {
        await new Promise(r => setTimeout(r,15))
      }
      const current = calls.filter(c => c[0] === label)
      assert.equal(current.length,expected,label+' total reads')
    }
    const pick = async (label,from,to) => {
      phase = label
      await menu(from === '' ? 'All courses' : 'Course '+from, 'Course '+to)
      await blockUntilRead(label,3)
      const reads = calls.filter(c => c[0] === label)
      assert.deepEqual(reads.map(([,k,s]) => [k,s]).sort(), [
        ['radar',String(to)],['grades',String(to)],['activity',admin ? String(to) : null],
      ].sort())
      await shown('Grade '+label)
    }
    const reveal = async label => {
      const finished = [radarPath,activityPath].map(want => p.waitForResponse(r => new URL(r.url()).pathname === want))
      turns[label][1].open()
      await Promise.all(finished.map(async r => (await r).finished()))
      // Let the response handlers, Vue jobs and the ECharts update finish before checking for stale mutations.
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    }
    await p.goto(origin+base+'?courseId=7',{waitUntil:'domcontentloaded'})
    await shown(title('initial')); await chart(10); await shown('Grade initial')
    await p.waitForLoadState('networkidle')
    await blockUntilRead('initial',admin ? 4 : 3)
    // Hold both the original read of 7 and the intermediate 8; final 7 returns first.
    await pick('old7',admin ? 7 : '',7)
    await pick('old8',7,8)
    await pick('latest7',8,7)
    await shown(title('latest7')); await chart(37)
    for (const label of ['old8','old7']) {
      await reveal(label)
      await shown(title(after ? 'latest7' : label))
      await chart(after ? 37 : turns[label][0])
    }
    // An obsolete HTTP error must not run the administrator's current-grade fallback.
    await pick('obsoleteError',7,7)
    await pick('fresh8',7,8)
    await chart(58); await shown(title('fresh8'))
    await reveal('obsoleteError'); await chart(58)
    if (admin && !after) {
      await p.waitForFunction(() => Array.from(document.querySelectorAll('span')).some(el => el.textContent === 'Grade fresh8'))
      assert.equal(await p.getByText(title('fresh8'),{exact:true}).count(),0)
    } else await shown(title('fresh8'))
    phase = 'range'
    await menu('Last 7 days','Last 30 days')
    await shown(title('range'))
    assert.deepEqual(calls.filter(([label]) => label === 'range'),[['range','activity',admin ? '8' : null]])
    // A *current* failure still follows the pre-existing role-specific behavior; retry is independent.
    await pick('currentError',8,8)
    await p.waitForLoadState('networkidle')
    await chart(58)
    if (admin) {
      assert.equal(await p.getByText('Grade currentError',{exact:true}).count(),2)
      assert.equal(await p.getByText(title('range'),{exact:true}).count(),0)
    } else await shown(title('range'))
    await pick('recover',8,8); await shown(title('recover')); await chart(78)
    await pick('leave',8,7)
    const next = '/'+role+'/help'
    await p.evaluate(to => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(to), next)
    await p.waitForURL(origin+next)
    await p.getByRole('heading', {name:'Find answers first then use the right path'}).waitFor()
    await p.locator('main .radar-chart').waitFor({state:'detached'})
    await reveal('leave'); await p.waitForLoadState('networkidle')
    assert.equal(await p.getByText(title('leave'),{exact:true}).count(),0)
    assert.equal(await p.locator('.radar-chart').count(),0)
    assert.deepEqual(writes,[]); assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode,role,reads:calls.length,old8:after?37:28,old7:after?37:17,
      stale503:admin&&!after?'grade fallback':'fresh8',current503:admin?'grade fallback':'range',left:true,writes:0}))
  } catch(e) {
    console.error({role,mode,phase,calls,url:p.url(),errors,networkFailures,main:(await p.locator('main').allTextContents()).join(' ').slice(0,2400)})
    throw e
  }
  finally { for(const [,held] of Object.values(turns)) held?.open(); await ctx.close() }
}
;(async () => {
  const b = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE})
  try { for (const role of process.argv.slice(4).length ? process.argv.slice(4) : ['teacher','admin']) await run(b,role) }
  finally { await b.close() }
})().catch(e=>{console.error(e); process.exitCode=1})
