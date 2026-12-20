// Synthetic loopback teacher roster, built frontend only; no service, real account, or database.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist = path.resolve(process.argv[2])
const before = process.argv.includes('before')
const route = '/teacher/courses/701/students'
const rosterPath = '/api/teachers/analytics/course/701/students'
const profile = { id: 71, role: 'TEACHER', username: 'fixture-teacher' }
const rosterReads = [], writes = [], errors = []
const dates = [11,2,9,2,16,7,4,12,3,8,19,13,4,11,5,18,1,6,17,3]
const rows = dates.map((d, i) => ({
  studentId: 1001+i, nickname: 'Roster Witness ' + String(i + 1).padStart(2,'0'),
  studentNo: 'SR-' + i, radarArea: 20-i, progress: i*4, averageGrade: 70 + i,
  lastActiveAt: '2016-11-' + String(d).padStart(2,'0') + 'T10:00:00.000Z'
}))
const mime = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png', '.woff2':'font/woff2', '.ico':'image/x-icon' }
const released = {active:false}
let release, fixtureRows=rows
const reply = (res, data) => res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({code:200,message:'ok',data}))
async function serve(req, res) {
  const u = new URL(req.url,'http://127.0.0.1')
  if (u.pathname.startsWith('/api/')) {
    if (req.method !== 'GET') { writes.push(req.method+' '+u.pathname); return res.writeHead(405).end() }
    if (u.pathname === '/api/users/profile') return reply(res, profile)
    if (u.pathname === '/api/courses/701') return reply(res,{id:701, title:'Synthetic Classroom'})
    if (u.pathname === rosterPath) {
      const query = Object.fromEntries(u.searchParams); rosterReads.push(query)
      if (query.sortBy==='lastActive' && !released.active) await new Promise(r => {release=r})
      return reply(res,{items:fixtureRows,total:fixtureRows.length,averageGrade:75,averageProgress:63})
    }
    return reply(res,/unread.*count/i.test(u.pathname)?0:[])
  }
  const candidate=path.resolve(dist,'.'+u.pathname)
  if (candidate !== dist && !candidate.startsWith(dist+path.sep)) return res.writeHead(404).end()
  const file = path.extname(candidate) ? candidate : path.join(dist,'index.html')
  try {
    const bytes=await fs.readFile(file)
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(bytes)
  } catch { res.writeHead(404).end() }
}
async function main() {
  await fs.access(path.join(dist,'index.html'))
  const server=http.createServer((req,res)=>void serve(req,res).catch(()=>res.destroy()))
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const origin='http://127.0.0.1:'+server.address().port
  let browser
  try {
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--disable-gpu']})
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:960}})
    page.setDefaultTimeout(10000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',r=>r.request().url().startsWith(origin+'/') ? r.continue() : r.abort())
    await page.addInitScript(()=>{
      localStorage.setItem('token','synthetic-teacher-only'); localStorage.setItem('locale','en-US')
      let stage=''
      window.__dateWork={sort:0,map:0}
      for (const method of ['sort','map']) {
        const original=Array.prototype[method]
        Array.prototype[method]=function(...args) {
          if (!this.length || !this[0] || typeof this[0].studentId!=='string' || !('lastActiveAt' in Object(this[0]))) return Reflect.apply(original,this,args)
          const earlier=stage;stage=method
          try {return Reflect.apply(original,this,args)} finally {stage=earlier}
        }
      }
      const RealDate=Date
      window.Date=new Proxy(RealDate,{construct(target,args,newTarget) {
        if (stage && typeof args[0]==='string' && args[0].startsWith('2016-11-')) window.__dateWork[stage]++
        return Reflect.construct(target,args,newTarget)
      }})
    })
    await page.goto(origin+route,{waitUntil:'domcontentloaded'})
    const ids=page.locator('tbody tr input[type=checkbox]')
    const order=()=>ids.evaluateAll(nodes=>nodes.map(n=>Number(n.value)))
    async function waitOrder(expected) {
      await page.waitForFunction(values => JSON.stringify([...document.querySelectorAll('tbody tr input[type=checkbox]')].map(n=>Number(n.value)))===JSON.stringify(values),expected)
      assert.deepEqual(await order(),expected)
    }
    const asIds=a=>a.map(r=>r.studentId)
    const dateSort=a=>[...a].sort((a,b)=> new Date(b.lastActiveAt).getTime()-new Date(a.lastActiveAt).getTime())
    const radar=/^(Sort by radar area|按雷达面积排序)$/i, active=/^(Sort by last active|按最后活动排序)$/i
    await waitOrder(asIds(rows))
    assert.deepEqual(rosterReads,[{page:'1',size:'20',sortBy:'radar'}])
    await page.getByRole('button',{name:radar}).click()
    await page.evaluate(()=>window.__dateWork={sort:0,map:0})
    await page.locator('.ui-popover-menu').getByRole('button',{name:active}).click()
    await waitOrder(asIds(dateSort(rows)))
    const local=await page.evaluate(()=>window.__dateWork)
    if (before) { assert.ok(local.sort>rows.length); assert.equal(local.map,0) }
    else assert.deepEqual(local,{sort:0,map:rows.length})
    // Same timestamp keeps the server order. Re-read returns a different order with
    // ties, explicit offsets, and a malformed timestamp, using the prior comparator as oracle.
    fixtureRows=[...rows].reverse().map((r,i)=>({...r,lastActiveAt:i===4?'not-a-date':i===2?'2016-11-02T18:00:00+08:00':r.lastActiveAt}))
    for(let i=0;i<100&&!release;i++) await new Promise(r=>setTimeout(r,20))
    assert.ok(release); released.active=true;release()
    await waitOrder(asIds(dateSort(fixtureRows)))
    await page.getByRole('button',{name:active}).click()
    await page.locator('.ui-popover-menu').getByRole('button',{name:radar}).click()
    await waitOrder(asIds(rows))
    for(let i=0;i<100&&rosterReads.length<3;i++) await new Promise(r=>setTimeout(r,20))
    assert.deepEqual(rosterReads,[{page:'1',size:'20',sortBy:'radar'}, {page:'1',size:'20',sortBy:'lastActive'}, {page:'1',size:'20',sortBy:'radar'}])
    assert.deepEqual(writes,[]); assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode:before?'before':'after',local,normalRows:rows.length,threeOrdersVerified:true,rosterReads,unexpectedWrites:writes.length,pageErrors:errors.length}))
  } finally { if (release) release(); if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r)) }
}
main().catch(e=>{console.error(e);process.exitCode=1})
