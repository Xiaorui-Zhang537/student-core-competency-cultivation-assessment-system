/* Actual help route/Pinia store. All responses intercepted on a synthetic loopback origin. */
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [dir, variant] = process.argv.slice(2)
assert.ok(['before','after'].includes(variant))
const dist = path.resolve(dir)
const origin = 'http://127.0.0.1:49175'
const items = ['alpha','beta'].map((slug,i)=>({id:i+1,slug,categoryId:9,title:'Fixture '+slug,contentMd:'Synthetic article '+slug}))
async function check(browser, role, name) {
  const page = await browser.newPage({viewport:{width:1300,height:950},serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(45000)
  page.setDefaultNavigationTimeout(120000)
  const base='/'+role.toLowerCase()+'/help', details=[], errors=[], external=[], writes=[]
  let lists=0
  const list=page.locator('#articles'), detail=page.locator('#articleDetail')
  const click=async slug=>{await list.getByRole('heading',{name:'Fixture '+slug,exact:true}).click();await detail.getByRole('heading',{name:'Fixture '+slug,exact:true}).waitFor();assert.equal((await detail.locator('.help-md').innerText()).trim(),'Synthetic article '+slug)}
  try {
    await page.addInitScript(()=>{
      localStorage.setItem('token','fixture-only');localStorage.setItem('locale','en-US')
      window.EventSource=class{addEventListener(){}close(){}}
      window.listReadDone=false
      const open=XMLHttpRequest.prototype.open
      XMLHttpRequest.prototype.open=function(method,url,...args) {
        if(new URL(url,location.href).pathname==='/api/help/articles')this.addEventListener('loadend',()=>window.listReadDone=true,{once:true})
        return open.call(this,method,url,...args)
      }
    })
    page.on('pageerror',e=>errors.push(e.message))
    await page.routeWebSocket('**/*',s=>s.close())
    await page.route('**/*',async rt=>{
      const req=rt.request(), u=new URL(req.url()), p=u.pathname
      if(u.origin!==origin){external.push(u.origin);return rt.abort()}
      if(req.method()!=='GET'){writes.push([req.method(),p]);return rt.abort()}
      if(!p.startsWith('/api/')){const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html');return file.startsWith(dist+path.sep)?rt.fulfill({path:file}):rt.abort()}
      const ok=data=>rt.fulfill({json:{code:200,data}})
      if(p==='/api/users/profile')return ok({id:44,role,username:'Fixture'})
      if(p==='/api/help/categories')return ok([{id:9,name:'Fixture category'}])
      if(p==='/api/help/articles'){++lists;return ok(items)}
      if(p.startsWith('/api/help/articles/')){const slug=p.split('/').at(-1);details.push([slug,u.searchParams.get('inc')]);return ok(items.find(x=>x.slug===slug))}
      return ok(p.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(p)?0:[])
    })
    const broken=['actual reload','cold query','cold hash'].includes(name)
    const query=name==='cold query'?'?section=articleDetail':name==='cold hash'?'#articleDetail':name==='ordinary FAQ'?'?section=faq':''
    await page.goto(origin+base+query,{waitUntil:'domcontentloaded'})
    if(name==='actual reload'){
      await click('alpha');await page.waitForURL('**/help?section=articleDetail')
      await page.reload({waitUntil:'domcontentloaded'})
    }
    await page.waitForFunction(()=>window.listReadDone)
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    if(name==='ordinary FAQ'){await page.locator('#faq').waitFor();assert.equal(await list.count(),0)}
    else if(name==='ordinary list'){await click('beta')}
    else{
      assert(broken)
      assert.equal(await detail.count(),0)
      if(variant==='before')assert.equal(await list.count(),0)
      else{await list.waitFor();assert.deepEqual(await list.locator('h3').allTextContents(),items.map(x=>x.title));await click('beta')}
    }
    assert.equal(lists,name==='actual reload'?2:1)
    const expected=[...(name==='actual reload'?[['alpha','true']]:[]),...((broken&&variant==='after')||name==='ordinary list'?[['beta','true']]:[])]
    assert.deepEqual(details,expected);assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[])
    console.log(JSON.stringify({variant,name,role,lists,detailGets:details,restored:broken?(variant==='before'?'blank':'article list'):name,writes,external,errors}))
  }finally{await page.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{for(const [role,name] of [['STUDENT','actual reload'],['TEACHER','cold query'],['ADMIN','cold hash'],['TEACHER','ordinary FAQ'],['STUDENT','ordinary list']])await check(b,role,name)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
