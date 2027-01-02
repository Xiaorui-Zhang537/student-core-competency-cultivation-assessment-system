// Exercise only the detail button against intercepted synthetic API responses.
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir, mode, ...args] = process.argv.slice(2)
const dist = path.resolve(dir), origin = 'http://127.0.0.1:39344'
assert(['before','after'].includes(mode))
const after = mode === 'after'
async function verify(browser, scenario) {
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(15000)
  let release, attempts=0, countReads=0, synced=false
  const entry=scenario.startsWith('center-')||scenario.startsWith('bell-')
  const writes=[], errors=[]
  const gate = new Promise(resolve=>release=resolve)
  const english = scenario === 'http'
  try {
    await page.addInitScript(lang=>{
      localStorage.setItem('token','fixture');localStorage.setItem('locale',lang)
      window.EventSource=class{addEventListener(){} close(){}}
    },english?'en-US':'zh-CN')
    page.on('pageerror', e=>errors.push(e.message))
    await page.routeWebSocket('**/*',ws=>ws.close())
    await page.route('**/*', async route=>{
      const r=route.request(), url=new URL(r.url()), p=url.pathname
      if(url.origin!==origin)return route.abort()
      const ok=data=>route.fulfill({json:{code:200,data}})
      if(r.method()!=='GET'){
        writes.push(r.method()+' '+p)
        if(writes.at(-1)!=='PUT /api/notifications/6/read')return route.abort()
        attempts++
        await gate
        if(attempts===1){
          if(scenario==='business'||scenario==='session-failure'||scenario.endsWith('-refused'))return route.fulfill({json:{code:409,message:'refused'}})
          if(scenario==='with-data')return route.fulfill({json:{code:409,message:'refused',data:null}})
          if(scenario==='http')return route.fulfill({status:503,json:{message:'unavailable'}})
        }
        synced=true
        return scenario==='success-no-data'?route.fulfill({json:{code:200,message:'ok'}}):ok(null)
      }
      if(!p.startsWith('/api/')){
        const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
        return file.startsWith(dist+path.sep)?route.fulfill({path:file}).catch(()=>route.abort()):route.abort()
      }
      if(p==='/api/users/profile')return ok({id:'21',username:'fixture',role:'STUDENT'})
      const row={id:'6',content:'synthetic receipt',title:'Fixture',type:'system',priority:'normal',isRead:synced}
      if(p==='/api/notifications/6')return ok(row)
      if(p==='/api/notifications/my'){
        const items=url.searchParams.get('isRead')==='false'&&synced?[]:[row]
        return ok({items,page:1,size:20,total:items.length,totalPages:items.length})
      }
      if(['/api/notifications/unread/count','/api/notifications/stats'].includes(p)){
        countReads++;return ok({unreadCount:synced?0:1})
      }
      return ok({})
    })
    await page.goto(origin+(entry?'/student/notifications':'/student/notifications/6'),{waitUntil:'domcontentloaded'})
    const button=page.getByRole('button',{name:english?'Mark as Read':'标记已读',exact:true})
    const status=read=>page.getByText(english?(read?'Read':'Unread'):(read?'已读':'未读'),{exact:true})
    const badge=page.locator('.notification-bell .glass-badge')
    const alert=page.getByRole('alert').filter({hasText:english?'Failed to mark as read.':'标记已读失败。'})
    await badge.filter({hasText:/^1$/}).waitFor()
    if(entry){
      // The real row opens a detail route rather than modifying a static center row.
      await page.locator('.notification-center .notification-item').waitFor()
      await page.locator('.notification-header .ui-pill--select').nth(1).click()
      const query=page.waitForEvent('requestfinished', r=>new URL(r.url()).searchParams.get('isRead')==='false')
      await page.locator('.ui-popover-menu').getByRole('button',{name:'未读',exact:true}).click();await query
      let item=page.locator('.notification-center .notification-item')
      if(scenario.startsWith('bell-')){
        await page.getByRole('button',{name:'通知中心',exact:true}).click()
        item=page.locator('.notification-dropdown .notification-item')
      }
      release();await item.first().click();await page.waitForURL(u=>u.pathname==='/student/notifications/6')
      const refused=scenario.endsWith('-refused')
      await page.locator('.max-w-3xl').getByText(refused?'未读':'已读',{exact:true}).waitFor()
      await page.getByRole('button',{name:'返回通知中心'}).click()
      const center=page.locator('.notification-center')
      await center.locator(refused?'.notification-item .notification-status.unread':'.empty-state').waitFor()
      assert.equal(await center.locator('.notification-item').count(),refused?1:0)
      assert.deepEqual(writes,['PUT /api/notifications/6/read']);assert.deepEqual(errors,[])
      console.log('PASS',mode,scenario,'returned to unread filter',refused?1:0);return
    }
    await button.waitFor();await status(false).waitFor()
    const before=countReads
    const match=r=>r.method()==='PUT'&&new URL(r.url()).pathname==='/api/notifications/6/read'
    const entered=page.waitForRequest(match), done=page.waitForEvent('requestfinished',match)
    await button.click();await entered
    if(scenario==='duplicate'){
      const box=await button.boundingBox()
      if(after)assert(await button.isDisabled())
      else assert(await button.isEnabled())
      const second=!after && page.waitForRequest(match)
      await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
      if(second)await second
    }
    if(scenario.startsWith('session'))await page.evaluate(()=>localStorage.setItem('token','new-fixture'))
    release();await done
    const failure=['business','with-data','http'].includes(scenario)
    if(after && failure){
      await alert.waitFor();await status(false).waitFor()
      assert(await button.isEnabled());assert.equal(await badge.innerText(),'1')
      assert.equal(attempts,1);assert.equal(countReads,before)
      await button.click();await status(true).waitFor()
      assert.equal(await alert.count(),0);assert.equal(attempts,2)
    }else if(scenario.startsWith('session') && after){
      await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='标记已读'&&!b.disabled))
      await status(false).waitFor();assert.equal(await alert.count(),0);assert.equal(await badge.innerText(),'1');assert.equal(countReads,before)
    }else{
      await status(true).waitFor();await badge.waitFor({state:'hidden'})
      assert.equal(attempts,!after && scenario==='duplicate'?2:1)
    }
    assert(writes.every(w=>w==='PUT /api/notifications/6/read'));assert.deepEqual(errors,[])
    console.log('PASS',mode,scenario,JSON.stringify({writes:writes.length,counts:countReads-before}))
  }finally{release();await page.close()}
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--disable-gpu','--disable-software-rasterizer']})
 try{
  const cases=after?['business','http','with-data','duplicate','success-no-data','session','session-failure','center-ok','center-refused','bell-ok','bell-refused']:['business','duplicate','success-no-data']
  for(const s of args.includes('--smoke')?['business','duplicate']:args.length?args:cases)await verify(b,s)
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
