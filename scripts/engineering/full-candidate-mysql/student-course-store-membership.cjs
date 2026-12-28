// Isolated production bundle, intercepted synthetic requests only. Counts work, not latency.
// node student-course-store-membership.cjs DIST before|after [--smoke]
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert.ok(['before','after'].includes(mode))
const after = mode === 'after', smoke = process.argv.includes('--smoke')
const origin = 'http://127.0.0.1:39852'
const catalog = Array.from({length:20}, (_, i) => {
  const id = i === 19 ? '07101' : i % 2 ? String(7101+i) : 7101+i
  return {id, title:'Catalog '+id, teacherName:'Fixture', ...(i===1||i===17?{endDate:'2000-01-01'}:{})}
})
const own = id => ({id, title:'Enrolled fixture '+id, teacherName:'Fixture', category:'Fixture', progress:30})
const paged = (items,size) => ({items,size,page:1,total:items.length,totalPages:1})
const emptyMetrics = {scans:0,comparisons:0,indexBuilds:0,indexedIds:0,lookups:0}
async function run(browser, empty=false) {
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}})
  const errors=[], reads=[], writes=[]
  let owned = empty ? [] : Array.from({length:12}, (_,i) => i % 2 ? String(i+7101) : i+7101)
  const added = '7115'
  page.setDefaultTimeout(8000)
  page.on('pageerror', e=>errors.push(e.message)); page.on('dialog', d=>d.accept())
  await page.addInitScript(({origin,emptyMetrics})=>{
    if(location.origin!==origin) return
    localStorage.setItem('locale','zh-CN');localStorage.setItem('token','synthetic')
    window.EventSource=class{addEventListener(){} close(){}}
    const metrics=window.fixtureMetrics={...emptyMetrics}
    // Count only operations on the synthetic student's own course array. Preserve callbacks/thisArg/results.
    const some=Array.prototype.some, map=Array.prototype.map
    const fixture=rows=>Boolean(rows?.[0]?.title?.startsWith('Enrolled fixture '))
    const has=Set.prototype.has
    Set.prototype.has=function(key) {
      if(typeof key==='string' && /^0?71[0-9]{2}$/.test(key) && this.size>=12 && has.call(this,'7101') && has.call(this,'7112')) metrics.lookups++
      return has.call(this,key)
    }
    Array.prototype.some=function(fn,ctx) {
      if(!fixture(this)) return some.call(this,fn,ctx)
      metrics.scans++
      return some.call(this,(...args)=>{metrics.comparisons++;return Reflect.apply(fn,ctx,args)})
    }
    Array.prototype.map=function(fn,ctx) {
      const out=map.call(this,fn,ctx)
      if(fixture(this) && out.every((v,i)=> v===String(this[i].id))) {
        metrics.indexBuilds++;metrics.indexedIds+=out.length
      }
      return out
    }
  }, {origin,emptyMetrics})
  await page.routeWebSocket('**/*', ws=>ws.close())
  await page.route('**/*',async rt=>{
    const req=rt.request(),{origin:host,pathname:p}=new URL(req.url()), method=req.method()
    if(host!==origin) return rt.abort()
    if(!p.startsWith('/api/')) {
      const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
      return f.startsWith(dist+path.sep)?rt.fulfill({path:f}):rt.abort()
    }
    const ok=data=>rt.fulfill({json:{code:200,data}})
    if(p==='/api/users/profile')return ok({id:'24',role:'STUDENT',username:'Fixture'})
    if(p==='/api/students/my-courses/paged'&&method==='GET'){reads.push('own');return ok(paged(owned.map(own),12))}
    if(p==='/api/courses'&&method==='GET'){reads.push('catalog');return ok(paged(catalog,20))}
    if(p==='/api/courses/'+added+'/enroll'&&['POST','DELETE'].includes(method)){
      writes.push(method+' '+p)
      owned=method==='POST'?[...owned,added]:owned.filter(id=>String(id)!==added)
      return rt.fulfill({json:{code:200,message:"Success"}})
    }
    if(method!=='GET'){errors.push(method+' '+p);return rt.abort()}
    return ok(/unread.*count/i.test(p)?0:[])
  })
  const metrics=()=>page.evaluate(()=>({...window.fixtureMetrics}))
  const diff=(a,b)=>Object.fromEntries(Object.keys(emptyMetrics).map(k=>[k,b[k]-a[k]]))
  const cards=page.locator('.course-store-card'), browse=page.getByRole('button',{name:'浏览课程',exact:true})
  const close=()=>page.getByRole('button',{name:'关闭',exact:true}).click()
  async function checkRows() {
    const rows=await cards.evaluateAll(nodes=>nodes.map(n=>{
      const b=n.querySelector('button')
      return [n.querySelector('h4').textContent.trim(),b.textContent.trim(),b.disabled]
    }))
    assert.deepEqual(rows,catalog.map(c=>{
      const has=owned.some(id=>String(id)===String(c.id))
      return [c.title,has?'退课':c.endDate?'报名已截止':'加入课程',!has&&Boolean(c.endDate)]
    }))
  }
  try {
    const catalogReady=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/courses')
    await page.goto(origin+'/student/courses',{waitUntil:'domcontentloaded'})
    await catalogReady
    if(!empty) await page.getByRole('heading',{name:'Enrolled fixture 7101',exact:true}).waitFor()
    const expectedWork=()=>catalog.reduce((n,c)=>{const i=owned.findIndex(id=>String(id)===String(c.id));return n+(i<0?owned.length:i+1)},0)
    const initialReads=reads.slice()
    assert.equal(initialReads.filter(r=>r==='catalog').length,1)
    assert.ok(initialReads.includes('own'))
    function assertWork(m, initial) {
      if (after) {
        assert.deepEqual([m.scans,m.comparisons,m.indexBuilds,m.indexedIds],[0,0,initial?1:0,initial?12:0])
        assert.ok(m.lookups>=catalog.length)
        assert.equal(m.lookups % catalog.length,0)
      } else {
        assert.deepEqual([m.indexBuilds,m.indexedIds,m.lookups],[0,0,0])
        assert.ok(m.scans>=catalog.length)
        assert.equal(m.scans % catalog.length,0)
        assert.equal(m.comparisons,expectedWork()*m.scans/catalog.length)
      }
    }
    const baseline=await metrics()
    await browse.click(); await cards.last().waitFor(); await checkRows()
    const first=diff(baseline,await metrics())
    if(!empty) assertWork(first,true)
    if(!empty) {
      await close(); await cards.last().waitFor({state:'hidden'})
      const snap=await metrics();await browse.click();await cards.last().waitFor();await checkRows()
      const reopened=diff(snap,await metrics())
      assertWork(reopened,false)
      console.log(JSON.stringify({case:'catalog-open-reopen',mode,first,reopened,owned:owned.length,catalog:catalog.length}))
    }
    if(!smoke){
      const btn=cards.filter({has:page.getByRole('heading',{name:'Catalog '+added,exact:true})}).getByRole('button')
      await btn.click();await btn.filter({hasText:'退课'}).waitFor();await checkRows()
      await btn.click();await btn.filter({hasText:'加入课程'}).waitFor();await checkRows()
      assert.deepEqual(writes,['POST /api/courses/'+added+'/enroll','DELETE /api/courses/'+added+'/enroll'])
      assert.deepEqual(reads,[...initialReads,'own','own'])
      console.log(JSON.stringify({case:empty?'empty-add-remove':'refresh-add-remove',mode,reads,writes}))
    }else{assert.deepEqual(writes,[]);assert.deepEqual(reads,initialReads)}
    assert.deepEqual(errors,[])
  }finally{await page.close()}
}
;(async()=>{
  const exec=process.env.CHROMIUM_EXECUTABLE
  const bin=!exec&&(await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch({executablePath:exec||await bin.executablePath(),args:bin?.args,headless:true})
  try{await run(browser);if(!smoke)await run(browser,true)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
