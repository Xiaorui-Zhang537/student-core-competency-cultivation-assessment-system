// Usage: node grading-history-order.cjs <production-dist> [--before] [--smoke]
// Only synthetic, intercepted GETs for a teacher's own history. No model invocation.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const origin = 'http://127.0.0.1:39651'
const dist = path.resolve(process.argv[2])
const before = process.argv.includes('--before')
const historyPath = '/api/ai/grade/history'
const tick = () => { let give; const promise = new Promise(r => {give=r}); return {give,promise} }
const within = (p, what) => Promise.race([p,new Promise((_,reject)=>setTimeout(()=>reject(Error(what)),10000).unref())])
const paged = (name,total=81,key='items') => ({total,[key]:name?[{id:17,fileName:name+'.txt',finalScore:4,model:'fixture'}]:[]})
async function run(browser, mode) {
  const page = await browser.newPage({viewport:{width:1440,height:1050},serviceWorkers:'block'})
  const queue=[],calls=[],blocked=[],details=[],errors=[],consoleErrors=[],all=[]
  page.setDefaultTimeout(12000)
  function plan(q,p,s,data,hold=false,status=200){
    const entry={q,p,s,data,hold,status,entered:tick(),release:tick()};queue.push(entry);all.push(entry);return entry
  }
  try {
    await page.emulateMedia({reducedMotion:'reduce'})
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text())})
    await page.addInitScript(()=>{
      localStorage.setItem('token','synthetic');localStorage.setItem('locale','zh-CN')
      window.EventSource=class{static OPEN=1;readyState=1;addEventListener(){}removeEventListener(){}close(){this.readyState=2}}
      window.doneHistory=0
      const open=XMLHttpRequest.prototype.open
      XMLHttpRequest.prototype.open=function(m,url,...rest){
        if(new URL(url,location.href).pathname==='/api/ai/grade/history')this.addEventListener('loadend',()=>window.doneHistory++,{once:true})
        return open.call(this,m,url,...rest)
      }
    })
    await page.route('**/*',async r=>{
      const req=r.request(), url=new URL(req.url()), s=url.pathname
      if(url.origin!==origin)return r.abort()
      if(!s.startsWith('/api/'))return r.fulfill({path:path.join(dist,path.extname(s)?s:'index.html')}).catch(()=>r.abort())
      if(req.method()!=='GET'){blocked.push(req.method()+' '+s);return r.abort()}
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(s===historyPath){
        const next=queue.shift(), actual=[url.searchParams.get('q')||'',+url.searchParams.get('page'),+url.searchParams.get('size')]
        calls.push(actual)
        if(!next || JSON.stringify(actual)!==JSON.stringify([next.q,next.p,next.s])){blocked.push('unexpected list '+JSON.stringify(actual));return r.abort()}
        next.entered.give();if(next.hold)await next.release.promise
        return next.status===200?ok(next.data):r.fulfill({status:next.status,json:{message:'fixture unavailable'}})
      }
      if(s===historyPath+'/17'){details.push(s);return ok({id:17,fileName:'fixture-detail.txt',rawJson:'not-json'})}
      if(s.startsWith('/api/ai/grade/')){blocked.push(s);return r.abort()}
      if(s==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Teacher'})
      if(/\/api\/(?:chat\/conversations\/my|notifications\/my|chat\/messages)$/.test(s))return ok({items:[],total:0})
      return ok(/unread.*count/.test(s)?0:[])
    })
    const btn=name=>page.getByRole('button',{name,exact:true})
    const input=page.locator('.search-wrap input:visible').last()
    const search=async q=>{await input.fill(q);await btn('搜索').click()}
    const settle=async n=>{await page.waitForFunction(n=>window.doneHistory===n,n);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))}
    const shown=async(name,pages,current=1)=>{
      assert.deepEqual(await page.locator('tbody td:first-child').allTextContents(),name?[name+'.txt']:[])
      assert.equal((await page.locator('.pg-current').innerText()).trim(),String(current))
      assert.equal((await page.locator('.pg-current ~ span').last().innerText()).trim(),String(pages))
    }
    const wait=e=>within(e.entered.promise,mode+': request did not enter')
    plan('',1,20,paged('seed'))
    await page.goto(origin+'/teacher/ai-grading/history'+(mode==='detail'?'?openId=17':''),{waitUntil:'domcontentloaded'})
    await settle(1);await shown('seed',5)
    if(['search','pending','latest-failure','old-failure','same-query'].includes(mode)){
      const a=plan('A',1,20,paged('A',121),true,mode==='old-failure'?503:200)
      await search('A');await wait(a)
      const q=mode==='same-query'?'A':'B'
      const b=plan(q,1,20,paged('B',21,'list'),mode==='pending',mode==='latest-failure'?503:200)
      await search(q);await wait(b)
      if(mode==='pending'){
        a.release.give();await settle(2);await shown(before?'A':'seed',before?7:5)
        b.release.give();await settle(3);await shown('B',2)
      }else{
        await settle(2)
        await shown(mode==='latest-failure'?'seed':'B',mode==='latest-failure'?5:2)
        a.release.give();await settle(3)
        if(mode==='old-failure')await shown('B',2)
        else if(mode==='latest-failure'){
          await shown(before?'A':'seed',before?7:5)
          plan(q,1,20,paged('retry',1));await search(q);await settle(4);await shown('retry',1)
        }else await shown(before?'A':'B',before?7:2)
      }
    }else if(mode==='page-size'){
      const a=plan('',2,20,paged('page2',81),true);await page.locator('.pg-btn').nth(2).click();await wait(a)
      plan('',1,10,paged('page1-size10',41));await btn('20').click();await btn('10').click()
      await settle(2);await shown('page1-size10',5)
      a.release.give();await settle(3);await shown(before?'page2':'page1-size10',before?9:5)
    }else if(mode==='normal'){
      plan('',2,20,paged('page2'));await page.locator('.pg-btn').nth(2).click();await settle(2);await shown('page2',5,2)
      // Search keeps the current page; the existing total watcher can then clamp it.
      plan('empty',2,20,paged('',0));await search('empty');await settle(3);await shown('',1)
      plan('empty',1,20,paged('retry',1));await search('empty');await settle(4);await shown('retry',1)
    }else if(mode==='detail'){
      await page.getByText('fixture-detail.txt',{exact:true}).waitFor()
      await btn('关闭').last().click()
      await page.locator('tbody button').first().click()
      await page.getByText('fixture-detail.txt',{exact:true}).waitFor()
      await btn('关闭').last().click()
      await page.locator('tbody button').last().click();await btn('取消').click()
      await shown('seed',5);assert.equal(details.length,2)
    }
    assert.deepEqual(queue,[]);assert.deepEqual(blocked,[])
    assert.deepEqual(errors,[])
    if(mode.includes('failure'))assert.ok(consoleErrors.some(x=>x.includes('API HTTP error: 503')),JSON.stringify(consoleErrors))
    console.log(mode,JSON.stringify({calls,details:details.length,pageErrors:errors}))
  }finally{for(const e of all)e.release.give();await page.close()}
}
;(async()=>{
 const e=process.env.CHROMIUM_EXECUTABLE, bin=!e && (await import(require.resolve('@sparticuz/chromium'))).default
 const browser=await chromium.launch(e?{executablePath:e,headless:true,args:['--no-sandbox']}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
 const modes=process.argv.includes('--smoke')?['search','page-size']:['search','pending','latest-failure','old-failure','same-query','page-size','normal','detail']
 try{for(const m of modes)await run(browser,m)}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
