// node drawer-avatar-index.cjs <production-dist> [--before]
// All requests intercepted. Count actual synthetic record key reads during drawer renders.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), before = process.argv.includes('--before')
const origin = 'http://127.0.0.1:39857'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
const frame = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
async function test(browser) {
  const page = await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:1050}})
  const profile = [], writes = [], errors = []
  const paged = {items:[],total:0,page:1,size:100,totalPages:0}
  page.on('pageerror',err=>errors.push(err.message))
  await page.addInitScript(()=>{localStorage.setItem('token','synthetic-only'); localStorage.setItem('locale','zh-CN')})
  await page.route('**/*',async r=>{
    const req=r.request(), u=new URL(req.url()), p=u.pathname
    if(u.origin!==origin) return r.abort()
    if(p.startsWith('/fixture-avatar/'))return r.fulfill({contentType:'image/png',body:png})
    if(!p.startsWith('/api/'))return r.fulfill({path:path.join(dist,path.extname(p)?p:'index.html')}).catch(()=>r.abort())
    const ok=data=>r.fulfill({json:{code:200,data}})
    if(req.method()!=='GET')writes.push([req.method(),p])
    if(p==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Teacher'})
    if(/^\/api\/users\/[^/]+\/profile$/.test(p))profile.push(p)
    if(p==='/api/teachers/contacts')return ok({groups:[]})
    if(p==='/api/notifications/stream')return r.fulfill({status:204,body:''})
    if(p==='/api/chat/conversations/my'||p==='/api/notifications/my')return ok(paged)
    return ok(/unread.*count/i.test(p)?0:[])
  })
  try {
    await page.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'})
    await page.getByRole('button',{name:'聊天',exact:true}).click()
    const list=page.getByRole('dialog').locator('.chatlist-surface')
    await list.waitFor()
    await page.waitForLoadState('networkidle')
    await frame(page)
    await page.evaluate(()=>{
      const store=window.__chat
      const counts=window.fixtureIdReads={contacts:0,recent:0}
      const img=n=>location.origin+'/fixture-avatar/'+n+'.png'
      const contact=(id,avatar)=>({get id(){counts.contacts++;return id},avatar})
      const recent=(peerId,peerName,avatar)=>({get peerId(){counts.recent++;return peerId},peerName,avatar})
      // Distinct row labels let us inspect first-match behavior without relying on row order.
      store.contacts=[...Array.from({length:50},(_,i)=>contact(5500+i,i===47||i===48?'':img(i))),contact('5547',img('later-contact'))]
      store.recentConversations=[
        ...Array.from({length:50},(_,i)=>recent(String(5500+i),'Row '+i,i===48?img('first-recent'):'')),
        recent(5547,'Later recent',img('later-recent')),recent(5548,'Earlier avatar fallback','')
      ]
    })
    const src=async(name,expected)=>{
      const slot=list.getByText(name,{exact:true}).locator('xpath=ancestor::button[1]')
      await slot.waitFor()
      assert.deepEqual(await slot.locator('img').evaluateAll(imgs=>imgs.map(i=>i.getAttribute('src'))),expected?[origin+'/fixture-avatar/'+expected+'.png']:[])
    }
    await list.getByText('Row 49',{exact:true}).waitFor()
    await frame(page)
    await src('Row 49','49');await src('Row 47',null);await src('Later recent','later-recent')
    await src('Earlier avatar fallback','first-recent')
    const initial=await page.evaluate(()=>({...window.fixtureIdReads}))
    assert.ok(initial.contacts >= 51)
    if(before)assert.ok(initial.contacts > 1000,JSON.stringify(initial))
    else assert.equal(initial.contacts,51)
    // Peer 49 is outside the prefetch window. Its in-place avatar change must repaint
    // without resetting the list or issuing a request. Numeric contact, string recent.
    await page.evaluate(()=>{window.__chat.contacts[49].avatar=location.origin+'/fixture-avatar/changed.png'})
    await frame(page);await src('Row 49','changed')
    const delta=await page.evaluate(c=>window.fixtureIdReads.contacts-c,initial.contacts)
    if(before)assert.ok(delta>0);else assert.equal(delta,0)
    await page.evaluate(()=>{window.__chat.contacts.unshift(window.__chat.contacts.pop())})
    await frame(page);await src('Row 47','later-contact')
    assert.deepEqual(profile,[]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log('PASS drawer avatar lookup',JSON.stringify({initial,avatarMutationContactReads:delta,profileReads:profile.length,writes:writes.length}))
  }finally{await page.close()}
}
;(async()=>{
  const executablePath=process.env.CHROMIUM_EXECUTABLE
  const binary=!executablePath&&(await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(executablePath?{executablePath,headless:true,args:['--no-sandbox']}:{executablePath:await binary.executablePath(),args:binary.args,headless:true})
  try{await test(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
