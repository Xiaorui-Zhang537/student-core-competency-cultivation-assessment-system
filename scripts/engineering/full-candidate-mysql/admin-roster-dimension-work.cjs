// Compiled UI; synthetic, loopback-only and read-only. Run DIST before|after.
const assert = require('node:assert/strict'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert(['before', 'after'].includes(mode))
const origin = 'http://127.0.0.1:39762', roster = '/api/teachers/analytics/course/51/students'
function rows(rev) {
  return Array.from({length:20}, (_,i) => {
    const dimensions = {fixtureD05:rev*100+i+0.5, '':999, secondD05:i}
    return {studentId:100+i, nickname:'R'+rev+'-row-'+i, studentName:'S'+i,
      dimensionScores:i<8?JSON.stringify(dimensions):i<16?dimensions:
        i===16?'{"fixtureBroken05":':i===17?{}:i===18?null:'{}'}
  })
}
async function run(b) {
  const p = await b.newPage({serviceWorkers:'block', reducedMotion:'reduce'})
  const reads=[], writes=[], external=[], errors=[]
  try {
    p.setDefaultTimeout(10000)
    await p.addInitScript(()=>{
      localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture')
      window.EventSource=class{addEventListener(){}removeEventListener(){}close(){}}
      window.counts={parse:0,entries:0,broken:0}
      const parse=JSON.parse,entries=Object.entries
      JSON.parse=function(source,...args){
        if(typeof source==='string' && source.startsWith('{"fixtureD05":'))window.counts.parse++
        if(source==='{"fixtureBroken05":')window.counts.broken++
        return parse.call(this,source,...args)
      }
      Object.entries=function(o){
        if(o && Object.hasOwn(o,'fixtureD05'))window.counts.entries++
        return entries.call(this,o)
      }
    })
    p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
    await p.route('**/*',async r=>{
      const q=r.request(),u=new URL(q.url()),k=u.pathname
      if(q.method()!=='GET'){writes.push(k);return r.abort()}
      if(u.origin!==origin){external.push(u.origin);return r.abort()}
      if(!k.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()
      }
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
      if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
      if(k===roster){
        reads.push(u.search)
        const term=u.searchParams.get('search'), items=term==='absent'?[]:rows(term==='fresh'?2:1)
        return ok({items,total:items.length,totalPages:1,page:1})
      }
      if(k==='/api/teachers/analytics/course/51')return ok({totalStudents:20,totalAssignments:0})
      return ok(/unread.*count/i.test(k)?0:[])
    })
    await p.goto(origin+'/admin/courses/51?tab=students',{waitUntil:'networkidle'})
    const table=p.getByRole('main').locator('table'), input=p.getByRole('main').locator('input:visible').first()
    async function check(rev) {
      await table.getByText('R'+rev+'-row-0',{exact:true}).waitFor()
      const state=await table.locator('tbody tr').evaluateAll(trs=>trs.map(tr=>{
        const cells=tr.querySelectorAll('td'), dims=cells[3]
        return {id:cells[0].textContent.trim(), values:[...dims.querySelectorAll('span.tabular-nums')].map(e=>e.textContent.trim()),
          noData:dims.textContent.includes('No radar data'),entryLabels:[...dims.querySelectorAll('span.truncate')].map(e=>e.textContent.trim())}
      }))
      assert.equal(state.length,20)
      state.forEach(({id,values,noData,entryLabels},i)=>{
        assert.equal(id,String(100+i))
        assert.deepEqual(values,i<16?[(rev*100+i+0.5).toFixed(1),i.toFixed(1)]:[])
        assert.equal(noData,i>=16)
        if(i<16){assert.equal(entryLabels.length,2);assert(entryLabels[0].includes('fixtureD05'));assert(entryLabels[1].includes('secondD05'))}
      })
    }
    await check(1)
    const first=await p.evaluate(()=>({...window.counts}))
    if(mode==='after')assert.deepEqual(first,{parse:8,entries:16,broken:1});else{assert(first.parse>=16);assert(first.entries>=32)}
    await input.fill('fresh');await check(2)
    const next=await p.evaluate(()=>({...window.counts}))
    if(mode==='after')assert.deepEqual(next,{parse:16,entries:32,broken:2});else{assert(next.parse>=32);assert(next.entries>=64)}
    await input.fill('absent')
    await table.locator('tbody tr td[colspan]').waitFor()
    assert.equal(await table.locator('tbody tr').count(),1)
    assert.deepEqual(reads.map(q=>new URLSearchParams(q).get('search')),[null,'fresh','absent'])
    assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[])
    console.log('PASS',mode,JSON.stringify({first,afterReplacement:next,rosterGETs:reads.length,visibleRowsPerNonemptyResult:20}))
  }finally{await p.close()}
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
 try{await run(b)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
