// Build real same-component history entries via the rendered admin dock, then use browser history.
// Only generated fixture identities/CSV; reject non-GET requests and all external origins.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist = path.resolve(process.argv[2]), after = process.argv[3] === 'after'
const origin = 'http://127.0.0.1:39692', csv = Buffer.from('id,name\n1,Fixture\n')
async function until(fn) {
  for (let i=0; i<2000; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 10)) }
  throw Error('Timed out waiting for fixture assertion')
}
async function run(browser, firstTab) {
  const p = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce', acceptDownloads:true})
  const lists=[], counts=[], exports=[], downloads=[], writes=[], external=[], errors=[]
  const role = firstTab === 'teachers' ? 'teacher' : ''
  const main = p.getByRole('main'), input = main.getByRole('textbox').first()
  const row = (r,k,s) => main.getByText([r||'user',k||'any',s||'all'].join('|'), {exact:true}).filter({visible:true})
  const exp = main.getByRole('button', {name:/export csv/i})
  const frames = () => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const nav = (label) => p.locator('button.dock-item[aria-label="'+label+'"]').click()
  try {
    await p.addInitScript(() => {
      localStorage.setItem('locale','en-US'); localStorage.setItem('token','fixture')
      window.EventSource = class { addEventListener(){} close(){} }
      window.exportDone = 0
      const open = XMLHttpRequest.prototype.open
      XMLHttpRequest.prototype.open = function(method,url,...rest) {
        if (String(url).includes('/admin/exports/users.csv')) this.addEventListener('loadend', () => ++window.exportDone, {once:true})
        return open.call(this,method,url,...rest)
      }
    })
    p.on('pageerror',e=>errors.push(e.message)); p.on('download',d=>downloads.push(d))
    await p.routeWebSocket('**/*', ws => ws.close())
    await p.route('**/*', async r => {
      const u = new URL(r.request().url()), k = u.pathname, q = u.searchParams
      if (u.origin !== origin) {external.push(k); return r.abort()}
      if (r.request().method() !== 'GET') {writes.push(k); return r.abort()}
      if (!k.startsWith('/api/')) {
        const f=path.resolve(dist, path.extname(k)?'.'+k:'index.html')
        return f.startsWith(dist+path.sep) ? r.fulfill({path:f}) : r.abort()
      }
      const ok = data => r.fulfill({json:{code:200,data}})
      if (k==='/api/users/profile') return ok({id:12,role:'ADMIN',username:'Fixture'})
      if (k==='/api/admin/users') {
        if (q.get('size')==='1') {counts.push(u.search); return ok({items:[],total:12})}
        const sig = ['role','keyword','status'].map(key=>q.get(key)||'')
        lists.push(sig)
        return ok({items:[{id:42,username:[sig[0]||'user',sig[1]||'any',sig[2]||'all'].join('|'),role:sig[0]||'student',status:sig[2]||'active'}],total:1})
      }
      if (k==='/api/admin/exports/users.csv') {exports.push({r,sig:['role','keyword','status'].map(key=>q.get(key)||'')}); return}
      return ok(/unread.*count/i.test(k)?0:[])
    })
    const initial = origin+'/admin/people?tab='+firstTab+'&q=alpha&status=active&keep=history'
    await p.goto(initial,{waitUntil:'domcontentloaded'})
    await row(role,'alpha','active').waitFor(); await until(()=>counts.length===4)
    await nav('Courses'); await p.waitForURL('**/admin/courses'); await p.locator('button.dock-item.active[aria-label="Courses"]').waitFor()
    await nav('People'); await p.waitForURL('**/admin/people')
    await row('','','').waitFor(); await frames()
    const n=lists.length, kpiStart=counts.length
    await exp.click(); await until(()=>exports.length===1); assert.deepEqual(exports[0].sig,['','',''])
    // Equivalent to selecting the earlier People entry from the native Back history menu.
    await p.evaluate(()=>history.go(-2)); await p.waitForURL(initial); await frames()
    const expectedBack=[role,after?'alpha':'',after?'active':'']
    await row(...expectedBack).waitFor(); assert.equal(await input.inputValue(),expectedBack[1])
    const done = await p.evaluate(()=>window.exportDone)+1
    await exports[0].r.fulfill({contentType:'text/csv',body:csv}); await p.waitForFunction(n=>window.exportDone>=n,done); await frames()
    if (firstTab==='users' && !after) await until(()=>downloads.length===1)
    assert.equal(downloads.length,firstTab==='users'&&!after?1:0)
    await exp.click(); await until(()=>exports.length===2); assert.deepEqual(exports[1].sig,expectedBack)
    await exports[1].r.fulfill({contentType:'text/csv',body:csv}); await until(()=>downloads.length===(firstTab==='users'&&!after?2:1))
    const downloaded=downloads.at(-1); assert.equal(downloaded.suggestedFilename(),'people_'+firstTab+'.csv')
    assert.deepEqual(fs.readFileSync(await downloaded.path()),csv)
    await p.evaluate(()=>history.go(2)); await p.waitForURL(origin+'/admin/people'); await frames()
    const fwd = after ? '' : role
    await row(fwd,'','').waitFor(); assert.equal(await input.inputValue(),'')
    if(firstTab === 'users') assert.deepEqual(lists.slice(n),after?[['','alpha','active'],['','','']]:[])
    await input.fill('manual'); await row(fwd,'manual','').waitFor(); await p.waitForURL(u=>u.searchParams.get('q')==='manual')
    await main.locator('button.ui-pill--select').first().click()
    await p.locator('.ui-popover-menu:visible').getByRole('button',{name:'Disabled',exact:true}).click()
    await row(fwd,'manual','disabled').waitFor()
    await p.waitForURL(u=>u.searchParams.get('q')==='manual' && u.searchParams.get('status')==='disabled')
    await exp.click(); await until(()=>exports.length===3); assert.deepEqual(exports[2].sig,[fwd,'manual','disabled'])
    await exports[2].r.fulfill({contentType:'text/csv',body:csv}); await until(()=>downloads.length===(firstTab==='users'&&!after?3:2))
    await frames()
    if (after) assert.deepEqual(lists.slice(n), firstTab==='users'
      ? [['','alpha','active'],['','',''],['','manual',''],['','manual','disabled']]
      : [['teacher','alpha','active'],['','manual',''],['','manual','disabled']])
    // Each role has now been shown; changing the active search must not reload two hidden lists.
    const tab = name => main.getByRole('button',{name,exact:true}).click()
    for (const [name,r] of [['Teachers','teacher'],['Students','student'],['Users','']]) {
      await tab(name); await row(r,'manual','disabled').waitFor()
    }
    await frames()
    const editIndex=lists.length
    await input.fill('fast'); await row('','fast','disabled').waitFor(); await frames()
    const activeReads=lists.slice(editIndex).map(sig=>sig[0]).sort()
    assert.deepEqual(activeReads,after?['']:['','student','teacher'])
    const revisitIndex=lists.length
    await tab('Teachers'); await row('teacher','fast','disabled').waitFor(); await frames()
    assert.deepEqual(lists.slice(revisitIndex), after?[['teacher','fast','disabled']]:[])
    // Keyboard input, immediately followed by a tab selection, without waiting for router.replace.
    await input.press('End'); await input.pressSequentially('123'); await tab('Students')
    await row('student','fast123','disabled').waitFor()
    await p.waitForURL(u=>u.searchParams.get('q')==='fast123' && u.searchParams.get('tab')==='students' && u.searchParams.get('status')==='disabled')
    assert.equal(await input.inputValue(),'fast123')
    await frames()
    assert.equal(counts.length,kpiStart); assert.deepEqual(writes,[]); assert.deepEqual(external,[]); assert.deepEqual(errors,[])
    console.log(after?'after':'before',firstTab,JSON.stringify({activeReads,historyLists:lists.slice(n),exports:exports.map(v=>v.sig),downloads:downloads.length,kpis:counts.length,writes,external,errors}))
  } catch(e) {console.error('fixture state',p.url(),lists,counts.length,exports.map(v=>v.sig),errors,(await p.locator('body').innerText()).slice(-1600)); throw e}
  finally {await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']}); try {for(const t of ['users','teachers']) await run(b,t)} finally {await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
