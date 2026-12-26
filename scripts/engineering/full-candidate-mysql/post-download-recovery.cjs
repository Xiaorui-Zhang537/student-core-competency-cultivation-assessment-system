// Compiled route, authenticated synthetic download responses, actual browser download events.
const assert = require('node:assert/strict'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg, mode] = process.argv.slice(2)
assert(['before','after'].includes(mode))
const dist = path.resolve(distArg), after = mode === 'after', origin = 'http://127.0.0.1:39896'
const areas = { TEACHER:'/teacher/community', STUDENT:'/student/community', ADMIN:'/admin/moderation/center' }
const files = [{id:19,originalName:'Brief.pdf'}, {id:28,fileName:'Notes.txt'}]
const post = { id:71, title:'Practice discussion', content:'Fixture', authorId:7, category:'学习讨论' }
const json = data => ({ json:{code:200,data} })
const fail = { status:503,json:{message:'Synthetic download failure'} }
const until = async (fn,msg) => {
  const end = Date.now() + 12000
  while (!await fn()) { assert(Date.now() < end,msg); await new Promise(r=>setTimeout(r,20)) }
}

async function run(browser, role, scenario) {
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(12000)
  const zh = scenario === 'repeat', main = page.locator('main')
  const rows = files.map(f => main.locator('.panel-v2-secondary').filter({has:page.getByTitle(f.originalName || f.fileName,{exact:true})}))
  const [first,second] = rows.map(r=>r.getByRole('button'))
  const status = rows[0].getByRole('status')
  const labels = zh ? ['下载','重试','此附件下载失败。'] : ['Download','Retry','Could not download this file.']
  const req = [], held = {19:[],28:[]}, pageErrors = [], handlerErrors = [], names = [], outside = []
  let details=0, lists=0, comments=0
  const leave = async () => {
    await page.goBack({waitUntil:'commit'}); await page.waitForURL(origin + areas[role])
    await first.waitFor({state:'detached'})
    await main.getByRole('heading',{name:post.title,exact:true}).first().waitFor()
  }
  const enter = async () => {
    await main.getByRole('heading',{name:post.title,exact:true}).first().click(); await first.waitFor()
    assert.equal(await first.innerText(),labels[0])
  }
  const flush = () => page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const settle = async (id,index,ok) => {
    await until(()=>held[id][index],'missing held download '+id+':'+index)
    const route=held[id][index], res=page.waitForResponse(r=>r.request()===route.request())
    const dl=ok ? page.waitForEvent('download') : null, bytes='Synthetic file '+id+' '+index
    await route.fulfill(ok ? {contentType:'application/octet-stream',body:bytes} : fail)
    await (await res).finished()
    if (dl) {
      const file=await dl; assert.equal(file.suggestedFilename(),id===19?'Brief.pdf':'Notes.txt')
      const chunks=[]; for await (const c of await file.createReadStream()) chunks.push(c)
      assert.equal(Buffer.concat(chunks).toString(),bytes)
    }
    await flush()
  }
  try {
    await page.addInitScript(locale=>{
      localStorage.setItem('token','fixture'); localStorage.setItem('locale',locale)
      window.EventSource=class {addEventListener(){} close(){}}
    },zh?'zh-CN':'en-US')
    page.on('pageerror',e=>pageErrors.push(e.message))
    page.on('console',async m=>{
      if(m.type()!=='error')return
      for(const a of m.args()){
        const info=await a.evaluate(v=>({code:v?.code,message:v?.message})).catch(()=>null)
        if(info?.code===503 && info?.message==='Download failed')handlerErrors.push(503)
      }
    })
    page.on('download',d=>names.push(d.suggestedFilename()))
    await page.routeWebSocket('**/*',r=>r.close())
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url()), k=u.pathname, method=r.request().method()
      if(u.protocol==='blob:' && method==='GET')return r.continue()
      if(u.origin!==origin || method!=='GET'){outside.push([method,k]);return r.abort()}
      if(!k.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html'); assert(f.startsWith(dist+path.sep)); return r.fulfill({path:f})
      }
      if(k==='/api/users/profile')return r.fulfill(json({id:7,username:'Fixture',role}))
      if(k==='/api/community/posts')return r.fulfill(json({items:[post],total:1}))
      if(k==='/api/community/posts/71'){details++;return r.fulfill(json(post))}
      if(k==='/api/community/posts/71/comments'){comments++;return r.fulfill(json({items:[],total:0}))}
      if(k==='/api/files/related'){
        assert.deepEqual(Object.fromEntries(u.searchParams),{purpose:'community_post',relatedId:'71'})
        lists++;return r.fulfill(json(files))
      }
      if(k.startsWith('/api/files/')){
        const m=k.match(/^\/api\/files\/(19|28)\/download$/);assert(m,k);assert.equal(u.search,'')
        assert.equal(r.request().headers().authorization,'Bearer fixture')
        assert.equal(r.request().headers().accept,'application/octet-stream')
        req.push(+m[1]);held[m[1]].push(r);return
      }
      return r.fulfill(json(k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[]))
    })
    await page.goto(origin+areas[role],{waitUntil:'domcontentloaded'}); await enter()
    const revisit=scenario.startsWith('revisit')
    let expectedErrors=0
    if(revisit){
      await first.click();await until(()=>held[19].length===1,'original visit GET');await leave();await enter()
      // Same post and file ID, new visit. Old result must not enable or fail the newer pending button.
      await first.click();await until(()=>held[19].length===2,'new visit GET')
      const oldOK=scenario==='revisit-success'
      await settle(19,0,oldOK)
      assert.equal(await status.count(),0);assert.equal(await first.isDisabled(),after)
      await settle(19,1,true);assert.equal(await first.isEnabled(),true)
      assert.deepEqual(names,oldOK?['Brief.pdf','Brief.pdf']:['Brief.pdf'])
      assert.deepEqual(req,[19,19]);if(!oldOK)expectedErrors++
    } else {
      await first.evaluate(b=>{b.click();b.click()})
      const n=after?1:2;await until(()=>held[19].length===n,'initial held reads')
      assert.equal(await first.isDisabled(),after);assert.equal(await second.isEnabled(),true)
      await second.click();await settle(28,0,true);assert.equal(await status.count(),0)
      // Only Notes has completed; a pending download is not a completed delivery.
      assert.deepEqual(names,['Notes.txt'])
      for(let i=0;i<n;i++)await settle(19,i,false)
      expectedErrors+=n;assert.equal(await first.isEnabled(),true)
      assert.equal(await first.innerText(),after?labels[1]:labels[0])
      if(after)assert.equal(await status.innerText(),labels[2]);else assert.equal(await status.count(),0)
      assert.equal(await rows[1].getByRole('status').count(),0)
      await first.click()
      let end=n
      if(scenario==='repeat'){
        await settle(19,n,false);expectedErrors++
        if(after)assert.equal(await status.innerText(),labels[2])
        await first.click();end++
      }
      await settle(19,end,true);assert.equal(await first.innerText(),labels[0]);assert.equal(await status.count(),0)
      assert.deepEqual(names,['Notes.txt','Brief.pdf'])
      assert.deepEqual(req,[...Array(n).fill(19),28,...Array(end-n+1).fill(19)])
    }
    if(!after && expectedErrors)await until(()=>handlerErrors.length+pageErrors.length===expectedErrors,'baseline failure handler')
    assert(pageErrors.every(e=>e==='Download failed'));assert.equal(handlerErrors.length+pageErrors.length,after?0:expectedErrors)
    assert.deepEqual([details,lists,comments],Array(3).fill(revisit?2:1));assert.deepEqual(outside,[])
    console.log('PASS download recovery',mode,role,scenario,JSON.stringify({req,names,errors:handlerErrors.length+pageErrors.length}))
  } catch(e){console.error({mode,role,scenario,req,names,pageErrors,handlerErrors,outside});throw e}
  finally{await page.close()}
}
;(async()=>{
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try{
    for(const role of Object.keys(areas))await run(b,role,'recover')
    for(const s of ['repeat','revisit-failure','revisit-success'])await run(b,'TEACHER',s)
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
