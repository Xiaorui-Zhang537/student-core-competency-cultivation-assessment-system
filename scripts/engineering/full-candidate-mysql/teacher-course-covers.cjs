// node teacher-course-covers.cjs FRONTEND_DIST before|after [--logout]
// Normal teacher course-list page, all HTTP requests fulfilled from synthetic fixtures/local build.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), before = process.argv[3] === 'before'
assert.ok(['before','after'].includes(process.argv[3]))
const origin = 'http://127.0.0.1:39890'
function gate() {
  let open
  return { promise: new Promise(resolve => { open = resolve }), release: () => open() }
}
async function main() {
  const executable = process.env.CHROMIUM_EXECUTABLE
  const bin = !executable && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch(executable ? { executablePath: executable, headless:true } :
    { executablePath: await bin.executablePath(), args: bin.args, headless:true })
  const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1440,height:1000}})
  page.setDefaultTimeout(12000)
  const errors = [], writes = [], counts = {}, gates = {shared:gate(), late:gate()}, finished = {}
  const rows = [['Alpha','shared'],['Bravo','shared'],['Charlie','retry'],['Delta','late'],['Echo',''],['Foxtrot','https://fixture.invalid/external.svg']].map(([title,coverImage],i)=>({id:51+i,title,coverImage,status:'PUBLISHED',category:'art',teacherId:12}))
  let lists = 0, allowRetry = false, ext = 0
  const frames = () => page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  async function until(fn, why) {
    for(let i=0;i<240;i++){ if(await fn())return; await page.waitForTimeout(25) }
    throw Error(why+' '+JSON.stringify({counts,finished,lists,errors}))
  }
  try {
    await page.addInitScript(()=>{
      localStorage.setItem('locale','zh-CN'); localStorage.setItem('token','synthetic')
      window.EventSource=class {addEventListener(){} close(){}}
      const active=new Set(), create=URL.createObjectURL.bind(URL), revoke=URL.revokeObjectURL.bind(URL)
      let created=0,revoked=0
      URL.createObjectURL=b=>{const u=create(b);if(b instanceof Blob && b.type==='image/svg+xml'){active.add(u); created++}return u}
      URL.revokeObjectURL=u=>{if(active.delete(u))revoked++; return revoke(u)}
      window.coverStats=()=>({created,revoked,active:active.size})
    })
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',async route=>{
      const req=route.request(), u=new URL(req.url()), p=u.pathname
      if(u.origin!==origin){if(u.hostname==='fixture.invalid')ext++;return route.abort()}
      if(!p.startsWith('/api/')){
        const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
        if(!file.startsWith(dist+path.sep))return route.abort()
        return route.fulfill({path:file}).catch(()=>route.abort())
      }
      if(req.method()!=='GET')writes.push([req.method(),p])
      const ok=data=>route.fulfill({json:{code:200,data}})
      if(p==='/api/users/profile')return ok({id:'12',role:'TEACHER',username:'Synthetic Teacher'})
      if(p==='/api/courses'){lists++;return ok({items:rows,total:rows.length,size:10,page:1,totalPages:1})}
      if(p==='/api/courses/55')return ok(rows[4])
      const f=p.match(/^\/api\/files\/(shared|late|retry)\/preview$/)
      if(f){const k=f[1];counts[k]=(counts[k]||0)+1
        if(gates[k]) await gates[k].promise
        const resp=k==='retry'&&!allowRetry?{status:404,body:''}:{contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="12"/>'}
        await route.fulfill(resp).catch(()=>{})
        finished[k]=(finished[k]||0)+1
        return
      }
      return ok(/unread.*count/i.test(p)?0:[])
    })
    const root=page.locator('main.flex-1')
    const heading=s=>root.getByRole('heading',{name:s,exact:true}).first()
    const images=s=>heading(s).locator('xpath=../..').locator('img')
    const stats=()=>page.evaluate(()=>window.coverStats())
    await page.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'})
    await heading('Bravo').waitFor()
    await until(()=>counts.shared>0 && finished.retry>0 && counts.late>0,'first previews')
    await frames()
    const initial=counts.shared
    if(before)assert.ok(initial>=2);else assert.equal(initial,1)
    assert.equal(await images('Charlie').count(),0)
    for(const s of ['Echo','Foxtrot'])assert.equal(await images(s).count(),0)
    assert.equal(ext,0)
    allowRetry=true
    // A real status filter refresh mounts fresh cards with the same file IDs.
    const oldList=lists
    await root.getByRole('button',{name:'草稿',exact:true}).first().click()
    await until(()=>lists>oldList && counts.retry>=2,'retry on fresh render')
    await until(()=>images('Charlie').evaluateAll(es=>es.some(e=>e.naturalWidth===16)),'retry displays')
    await frames()
    const held=counts.shared
    if(before)assert.ok(held>initial);else assert.equal(held,1)
    gates.shared.release()
    await until(()=>finished.shared>=held,'all shared responses')
    for(const s of ['Alpha','Bravo'])await until(()=>images(s).evaluateAll(es=>es.some(e=>e.naturalWidth===16)),'shared image visible')
    assert.equal(await images('Alpha').getAttribute('src'),await images('Bravo').getAttribute('src'))
    const inView=await stats()
    if(!before)assert.deepEqual(inView,{created:2,active:2,revoked:0})
    if(process.argv.includes('--logout')){
      await page.getByRole('button',{name:'我',exact:true}).click()
      await page.getByRole('button',{name:'退出登录',exact:true}).click()
      await page.waitForURL(u=>u.pathname==='/auth/login')
    } else {
      await heading('Echo').click()
      await page.waitForURL(u=>u.pathname==='/teacher/courses/55')
    }
    await frames()
    const left=await stats()
    gates.late.release()
    await until(()=>finished.late===counts.late,'late previews settle')
    await frames()
    const final=await stats()
    if(before){assert.equal(left.revoked,0);assert.ok(final.active>left.active)}
    else {assert.deepEqual(left,{created:2,revoked:2,active:0});assert.deepEqual(final,left)}
    assert.equal(ext,0);assert.deepEqual(errors,[])
    assert.deepEqual(writes,process.argv.includes('--logout')?[['POST','/api/auth/logout']]:[])
    console.log('PASS',JSON.stringify({initial,held,counts,lists,inView,left,final,errors,writes}))
  } finally {Object.values(gates).forEach(g=>g.release());await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
