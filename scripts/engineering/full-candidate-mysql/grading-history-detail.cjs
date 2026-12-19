// Usage: node grading-history-detail.cjs <production-dist> [--before] [--smoke]
// One synthetic teacher in an isolated browser; all API responses are fixtures.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2])
const before = process.argv.includes('--before')
const origin = 'http://127.0.0.1:39651'
const history = '/api/ai/grade/history'
const gate = () => { let give; const promise = new Promise(r => { give=r }); return {give,promise} }
const within = (p,label) => Promise.race([p,new Promise((_,reject)=>setTimeout(()=>reject(Error(label)),10000).unref())])
const records = [17,18].map(id=>({id,fileName:'row-'+id+'.txt',model:'fixture',finalScore:4}))
async function run(browser,mode) {
  const page = await browser.newPage({viewport:{width:1440,height:1050},serviceWorkers:'block'})
  const plans=[], all=[], calls=[], blocked=[], errors=[], logs=[]
  const plan=(id,name,hold=false,status=200)=>{
    const e={id,name,hold,status,entered:gate(),release:gate()};plans.push(e);all.push(e);return e
  }
  const entered=e=>within(e.entered.promise,mode+' did not enter request '+e.id)
  const settle=async n=>{
    await page.waitForFunction(n=>window.completedHistory===n,n)
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  }
  const header=page.locator('.modal-header h3')
  const shown=async name=>{assert.deepEqual(await header.allTextContents(),name?[name]:[],mode)}
  const select=id=>page.locator('tbody tr').filter({hasText:'row-'+id+'.txt'}).getByRole('button').first().click()
  const close=()=>page.getByRole('button',{name:'关闭',exact:true}).last().click()
  page.setDefaultTimeout(10000)
  try {
    await page.emulateMedia({reducedMotion:'reduce'})
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')logs.push(m.text())})
    await page.addInitScript(()=>{
      localStorage.setItem('token','synthetic');localStorage.setItem('locale','zh-CN')
      window.EventSource=class{static OPEN=1;readyState=1;addEventListener(){}removeEventListener(){}close(){this.readyState=2}}
      window.completedHistory=0
      const orig=XMLHttpRequest.prototype.open
      XMLHttpRequest.prototype.open=function(m,url,...rest){
        if(/^\/api\/ai\/grade\/history(?:\/\d+)?$/.test(new URL(url,location.href).pathname))this.addEventListener('loadend',()=>window.completedHistory++,{once:true})
        return orig.call(this,m,url,...rest)
      }
    })
    await page.route('**/*',async r=>{
      const req=r.request(), url=new URL(req.url()), s=url.pathname
      if(url.origin!==origin)return r.abort()
      if(!s.startsWith('/api/'))return r.fulfill({path:path.join(dist,path.extname(s)?s:'index.html')}).catch(()=>r.abort())
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(req.method()!=='GET'){blocked.push(req.method()+' '+s);return r.abort()}
      if(s===history || s.startsWith(history+'/')){
        const id=s===history?'list':Number(s.slice(history.length+1)), e=plans.shift();calls.push(id)
        if(!e || e.id!==id){blocked.push('unplanned '+s);return r.abort()}
        e.entered.give();if(e.hold)await e.release.promise
        if(e.status!==200)return r.fulfill({status:e.status,json:{message:'fixture unavailable'}})
        return ok(id==='list'?{total:2,items:records}:e.name===null?null:{id,fileName:e.name,rawJson:'fixture'})
      }
      if(s.startsWith('/api/ai/grade/')){blocked.push(s);return r.abort()}
      if(s==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Teacher'})
      if(/\/api\/(?:chat\/conversations\/my|notifications\/my|chat\/messages)$/.test(s))return ok({items:[],total:0})
      return ok(/unread.*count/.test(s)?0:[])
    })
    const auto=mode.startsWith('auto')
    const initial=plan('list',null,mode==='auto-delayed-list')
    let a
    if(auto && mode!=='auto-delayed-list')a=plan(17,mode==='auto-null'?null:'auto-A',!['auto-normal','auto-null'].includes(mode),mode==='auto-failure'?503:200)
    await page.goto(origin+'/teacher/ai-grading/history'+(auto?'?openId=17':''),{waitUntil:'domcontentloaded'})
    await entered(initial)
    if(mode==='auto-delayed-list'){
      const second=plan('list',null)
      await page.locator('.search-wrap input:visible').last().fill('row')
      await page.getByRole('button',{name:'搜索',exact:true}).click();await entered(second);await settle(1)
      plan(18,'manual-B');await select(18);await settle(2);await shown('manual-B')
      if(before)plan(17,'auto-A')
      initial.release.give();await settle(before?4:3);await shown(before?'auto-A':'manual-B')
    } else if(mode==='auto-normal'){
      await entered(a);await settle(2);await shown('auto-A');await close();await shown(null)
      plan(18,'manual-B');await select(18);await settle(3);await shown('manual-B')
    } else if(mode==='auto-null'){
      await entered(a);await settle(2);await shown(null)
      plan(17,null);await select(17);await settle(3);await shown('row-17.txt')
    } else if(mode==='auto-failure'){
      await entered(a);a.release.give();await settle(2);await shown(null)
      plan(17,'retry-A');await select(17);await settle(3);await shown('retry-A')
    } else {
      await settle(1)
      if(!auto){
        a=plan(17,'old-A',true,mode==='old-failure'?503:200)
        await select(17)
      }
      await entered(a)
      const pending=mode==='B-pending', fail=mode==='B-failure'
      const b=plan(18,'manual-B',pending,fail?503:200);await select(18);await entered(b)
      if(pending){
        a.release.give();await settle(2);await shown(before?'old-A':null)
        b.release.give();await settle(3);await shown('manual-B')
      }else{
        await settle(2);await shown(fail?null:'manual-B')
        const dismissed=['close-footer','close-header'].includes(mode)
        if(dismissed){
          if(mode==='close-header')await page.locator('.modal-header button').click()
          else await close()
          await shown(null)
        }
        a.release.give();await settle(3)
        await shown(mode==='old-failure'?'manual-B':before?(auto?'auto-A':'old-A'):(fail||dismissed?null:'manual-B'))
        if(fail){
          if(before)await close()
          plan(18,'retry-B');await select(18);await settle(4);await shown('retry-B')
        }
      }
    }
    assert.deepEqual(plans,[]);assert.deepEqual(blocked,[]);assert.deepEqual(errors,[])
    if(mode.includes('failure'))assert.ok(logs.some(x=>x.includes('API HTTP error: 503')),JSON.stringify(logs))
    console.log(mode,JSON.stringify({calls,modal:await header.allTextContents(),pageErrors:errors}))
  }finally{for(const e of all)e.release.give();await page.close()}
}
;(async()=>{
  const e=process.env.CHROMIUM_EXECUTABLE, bin=!e && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(e?{executablePath:e,headless:true,args:['--no-sandbox']}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  const modes=process.argv.includes('--smoke')?['close-footer','auto-delayed-list']:['manual','B-pending','B-failure','old-failure','close-footer','close-header','auto-overlap','auto-delayed-list','auto-normal','auto-failure','auto-null']
  try{for(const m of modes)await run(browser,m)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
