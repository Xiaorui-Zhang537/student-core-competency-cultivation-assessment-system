// Real exported bytes versus the radar legend painted by the normal student route.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir, mode = 'after', locale = 'en-US'] = process.argv.slice(2)
assert.ok(['before','after'].includes(mode) && ['en-US','zh-CN'].includes(locale))
const dist = path.resolve(dir), origin = 'http://127.0.0.1:39471'
const regular = '/api/ability/student/radar', compare = regular + '/compare', insights = '/api/ability/student/dimension-insights'
const student = locale === 'en-US' ? 'Student' : '学生', clazz = locale === 'en-US' ? 'Class' : '班级'
const types = ['normal','both','B','A','none','normal']
const dims = ['Evidence, "一"', 'Second', 'Third']
const quoted = s => '"' + s.replaceAll('"','""') + '"'
async function run(browser) {
  const ctx = await browser.newContext({acceptDownloads:true,serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1300,height:900}})
  const p = await ctx.newPage(); p.setDefaultTimeout(25000)
  const radars=[], insightReads=[], errors=[], writes=[], files=[]
  try {
    await p.addInitScript(({origin,locale}) => {
      if (location.origin !== origin) return
      localStorage.setItem('token','fixture'); localStorage.setItem('locale',locale)
      window.EventSource = class {close(){} addEventListener(){}}
      // Observe, but never replace, the canvas legend, Blob download, or HTTP response.
      const proto = CanvasRenderingContext2D.prototype, draw = proto.fillText, clear = proto.clearRect
      proto.fillText = function(s,...args) {
        if (this.canvas.closest('.radar-chart')) (this.canvas.fixtureText ||= []).push(String(s))
        return draw.call(this,s,...args)
      }
      proto.clearRect = function(...args) { this.canvas.fixtureText=[]; return clear.apply(this,args) }
      const make=URL.createObjectURL.bind(URL); window.csvTypes=[]
      URL.createObjectURL = blob => {if(blob.type.startsWith('text/csv')) window.csvTypes.push(blob.type); return make(blob)}
    },{origin,locale})
    p.on('pageerror',e=>errors.push(e.message))
    await p.routeWebSocket('**/*',ws=>ws.close())
    await p.route('**/*',async route=>{
      const req=route.request(), u=new URL(req.url()), k=u.pathname
      assert.equal(u.origin,origin)
      if(req.method()!=='GET' && !(req.method()==='POST' && [compare,insights].includes(k))) {
        writes.push(req.method()+' '+k); return route.abort()
      }
      if(!k.startsWith('/api/')) {
        const f=path.resolve(dist,path.extname(k) ? '.'+k : 'index.html')
        return f.startsWith(dist+path.sep) ? route.fulfill({path:f}) : route.abort()
      }
      const ok=data=>route.fulfill({json:{code:200,data}})
      if(k==='/api/users/profile') return ok({id:12,role:'STUDENT',username:'Synthetic'})
      if(k==='/api/students/my-courses/paged') return ok({items:[{id:101,title:'Course 101'}],total:1})
      if(k===regular) {
        radars.push('normal');assert.equal(u.searchParams.get('courseId'),'101')
        return ok({dimensions:dims,studentScores:[11,0,13],classAvgScores:[21,22,23]})
      }
      if(k===compare) {
        const {courseId,includeClassAvg:avg}=req.postDataJSON();assert.equal(courseId,'101');radars.push(avg)
        return ok({dimensions:dims,seriesA:{studentScores:[11,0,13],classAvgScores:['both','A'].includes(avg)?[21,22,23]:[]},
          seriesB:{studentScores:[31,32,33],classAvgScores:['both','B'].includes(avg)?[41,42,43]:[]}})
      }
      if(k===insights) {insightReads.push(k);return ok({items:[]})}
      return ok(/unread.*count/.test(k) ? 0 : [])
    })
    const btn=p.getByRole('button',{name:locale==='en-US'?'Export CSV':'导出CSV',exact:true}).first()
    for(const [i,avg] of types.entries()) {
      const response=p.waitForResponse(r=>new URL(r.url()).pathname===(avg==='normal'?regular:compare))
      if(i===0) await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
      else if(i===1 || avg==='normal') await p.locator('button[aria-pressed="'+(i===1?'false':'true')+'"]').first().click()
      else {
        await p.locator('button.ui-pill--select').nth(1).click()
        await p.locator('.ui-popover-menu').getByRole('button').nth({A:1,B:2,none:3}[avg]).click()
      }
      await (await response).finished()
      const series=[[student,[11,0,13]],[clazz,[21,22,23]]]
      if(avg!=='normal') {
        series.splice(0,series.length,['A - '+student,[11,0,13]])
        if(['both','A'].includes(avg)) series.push(['A - '+clazz,[21,22,23]])
        series.push(['B - '+student,[31,32,33]])
        if(['both','B'].includes(avg)) series.push(['B - '+clazz,[41,42,43]])
      }
      const names=series.map(([name])=>name)
      await p.waitForFunction(expected=>{
        const labels=[...document.querySelectorAll('.radar-chart canvas')].flatMap(c=>c.fixtureText||[])
          .filter(x=>/^(?:[AB] - )?(Student|Class|学生|班级)$/.test(x))
        return JSON.stringify([...new Set(labels)].sort())===JSON.stringify(expected.sort())
      },[...names],{timeout:25000})
      const pending=p.waitForEvent('download');await btn.click();const d=await pending
      assert.equal(await d.failure(),null);assert.equal(d.suggestedFilename(),'student_radar_101.csv')
      const wide=avg!=='normal' && mode==='after'
      const columns=wide ? series : [series[0],series.find(([name])=>name.endsWith(clazz))]
      const expected=[wide ? ['dimension',...names.map(quoted)].join(',') : 'dimension,student,class',
        ...dims.map((dim,j)=>[quoted(dim),...columns.map(s=>s?.[1][j]??'')].join(','))].join('\n')
      assert.deepEqual(fs.readFileSync(await d.path()),Buffer.from(expected,'utf8'))
      files.push({avg,legend:names,columns:columns.length+1})
    }
    assert.deepEqual(radars,types);assert.equal(insightReads.length,types.length)
    assert.deepEqual(await p.evaluate(()=>window.csvTypes),types.map(()=>'text/csv;charset=utf-8;'))
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
    console.log(JSON.stringify({mode,locale,files,radarReads:radars.length,insightReads:insightReads.length,writes:0}))
  } catch(error) {
    console.error(JSON.stringify({radars,files,errors,writes,labels:await p.locator(".radar-chart canvas").evaluateAll(cs=>cs.map(c=>c.fixtureText))}));throw error
  } finally {await ctx.close()}
}
;(async()=>{const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']})
try {await run(browser)} finally {await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
