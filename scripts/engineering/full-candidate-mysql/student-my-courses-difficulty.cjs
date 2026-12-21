// Usage: node student-my-courses-difficulty.cjs DIST before|after
// The UI always receives an already-paged synthetic list. Sort must never fetch another page.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after'
assert.ok(['before', 'after'].includes(mode))
const origin = 'http://127.0.0.1:39747', own = '/api/students/my-courses/paged', catalog = '/api/courses'
const sets = {
  normal: ['advanced','beginner','intermediate','advanced',null,'beginner'],
  compatibility: ['高级',undefined,'中级','入门','unknown'],
  omitted: [undefined,undefined],
  empty: []
}
const orders = {
  normal: [[4,1,5,2,0,3],[0,3,2,1,5,4]],
  compatibility: [[1,4,3,2,0],[0,2,3,1,4]]
}
const paged = items => ({page:1,size:12,total:items.length,totalPages:items.length?1:0,items})
async function scenario(browser, name) {
  const context = await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:960}})
  try {
    const p = await context.newPage()
    p.setDefaultTimeout(25000)
    const rows = sets[name].map((difficulty,i)=>({id:i+101,title:'Fixture '+i,difficulty,progress:i*10,category:'Fixture',teacherName:'Test teacher'}))
    const errors=[], writes=[], reads=[]
    p.on('pageerror', e=>errors.push(e.message))
    await p.addInitScript(()=>{
      localStorage.setItem('token','fixture-only')
      localStorage.setItem('locale','en-US')
      window.EventSource=class { addEventListener(){} close(){} }
    })
    await p.routeWebSocket('**/*', ws=>ws.close())
    await p.route('**/*', async rt=>{
      const req=rt.request(), url=new URL(req.url())
      if (url.origin!==origin) { errors.push(url.origin);return rt.abort() }
      if (!url.pathname.startsWith('/api/')) {
        const file=path.resolve(dist,path.extname(url.pathname)?'.'+url.pathname:'index.html')
        return file.startsWith(dist+path.sep)?rt.fulfill({path:file}):rt.abort()
      }
      if (req.method()!=='GET') {writes.push(req.method()+' '+url.pathname);return rt.abort()}
      reads.push(url.pathname+url.search)
      const ok=data=>rt.fulfill({json:{code:200,data}})
      if (url.pathname===own && url.searchParams.get('size')==='1000') return ok(paged([]))
      if (url.pathname===own) {
        assert.equal(url.searchParams.get('page'),'1');assert.equal(url.searchParams.get('size'),'12')
        return ok(paged(rows))
      }
      if (url.pathname===catalog) return ok(paged([{id:991,title:'Catalog-only course',difficulty:'advanced'}]))
      if (url.pathname==='/api/users/profile') return ok({id:'42',role:'STUDENT',username:'Fixture'})
      return ok(/unread.*count/i.test(url.pathname)?0:url.pathname.endsWith('/paged')?paged([]):[])
    })
    await Promise.all([p.waitForResponse(r=>new URL(r.url()).pathname===catalog),p.goto(origin+'/student/courses',{waitUntil:'domcontentloaded'})])
    if (rows.length) await p.getByRole('heading',{name:'Fixture 0',exact:true}).waitFor()
    else await p.getByRole('heading',{name:'No courses found',exact:true}).waitFor()
    const headings=p.locator('main h3').filter({hasText:/^Fixture \d+$/})
    const order=async()=>(await headings.allTextContents()).map(t=>Number(t.slice(8)))
    const sourceOrder=rows.map((_,i)=>i)
    assert.deepEqual(await order(),sourceOrder)
    const courseReads=()=>reads.filter(u=>u.startsWith(own+'?')||u.startsWith(catalog+'?'))
    const nonPollingReads=()=>reads.filter(u=>u!=='/api/notifications/unread/count').slice().sort()
    const initial = nonPollingReads()
    const cardText=async()=>(await p.locator('main .cursor-pointer.group.rounded-2xl').allTextContents()).sort()
    const content=await cardText(); assert.equal(content.length, rows.length)
    const observed = []
    let current='Default'
    for (const [j,chosen] of ['Low to High','High to Low','Default'].entries()) {
      await p.getByRole('main').getByRole('button',{name:current,exact:true}).click({noWaitAfter:true})
      await p.locator('.ui-popover-menu').getByRole('button',{name:chosen,exact:true}).click({noWaitAfter:true})
      await p.getByRole('main').getByRole('button',{name:chosen,exact:true}).waitFor()
      const expected = after && j<2 && orders[name]?orders[name][j]:sourceOrder
      const actual=await order();assert.deepEqual(actual,expected)
      assert.deepEqual(await cardText(),content)
      observed.push(actual);current=chosen
    }
    assert.deepEqual(nonPollingReads(),initial);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    assert.equal(reads.filter(u=>u.startsWith(own+'?') && new URL(u,origin).searchParams.get('size')==='12').length,1)
    assert.equal(reads.filter(u=>u.startsWith(catalog+'?')).length,1)
    console.log(JSON.stringify({mode,name,observed,reads:courseReads().sort(),nonPollingReads:initial,writes,errors}))
  } finally {await context.close()}
}
;(async()=>{
  const exe=process.env.CHROMIUM_EXECUTABLE
  const bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
  const b=await chromium.launch({headless:true,args:bin?.args,executablePath:exe||await bin.executablePath()})
  try {for(const name of Object.keys(sets))await scenario(b,name)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
