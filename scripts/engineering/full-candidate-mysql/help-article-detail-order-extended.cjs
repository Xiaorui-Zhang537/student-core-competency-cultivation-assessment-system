// Real production Vue routes and DOM actions, loopback-only synthetic data.
// node help-article-detail-order.cjs <frontend-dist> before|after [--smoke]
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [distArg, mode, scope] = process.argv.slice(2), after = mode === 'after'
assert.ok(['before', 'after'].includes(mode))
const dist = path.resolve(distArg), origin = 'http://127.0.0.1:49763'
const list = ['alpha','beta'].map((slug,i)=>({id:i+1,slug,categoryId:9,title:'Fixture '+slug,contentMd:'Synthetic article '+slug}))
function gate() {let resolve; const promise=new Promise(r=>resolve=r);return {promise,resolve}}
async function run(browser, name, role, locale) {
 const page=await browser.newPage({viewport:{width:1300,height:950},reducedMotion:'reduce',serviceWorkers:'block'})
 const holds=[], details=[], faults=[], blocked=[], writes=[], lists=[]
 const zh=locale==='zh-CN', base='/'+role.toLowerCase()+'/help'
 const detail=page.locator('#articleDetail'), area=page.locator('#articles'), titles=area.locator('h3')
 const alertText=zh?'这篇文章暂时打不开，请点击文章重试。':'Could not open this article. Select it again to retry.'
 const alert=area.getByText(alertText,{exact:true})
 const frames=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
 const click=async slug=>{
  const n=holds.length+1
  await area.getByRole('heading',{name:'Fixture '+slug,exact:true}).click()
  await page.waitForFunction(n=>window.helpReads.length===n,n)
  for(let k=0;k<500 && holds.length<n;k++)await new Promise(r=>setTimeout(r,10))
  assert.equal(holds.length,n);assert.deepEqual(details[n-1],[slug,'true'])
 }
 const reply=async (i,status=200)=>{
  holds[i].resolve(status);await page.waitForFunction(i=>window.helpReads[i]?.done,i);await frames()
 }
 const article=async slug=>{
  await detail.getByRole('heading',{name:'Fixture '+slug,exact:true}).waitFor()
  assert.equal((await detail.locator('.help-md').innerText()).trim(),'Synthetic article '+slug)
 }
 const nav=section=>page.locator('main nav').last().getByRole('button').nth(section==='faq'?0:1).click()
 const changeRoute=url=>page.evaluate(url=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(url),url)
 const listReady=async()=>{await titles.nth(1).waitFor();assert.deepEqual(await titles.allTextContents(),list.map(a=>a.title))}
 page.setDefaultTimeout(45000); page.setDefaultNavigationTimeout(120000)
 try{
  await page.addInitScript(locale=>{
   localStorage.setItem('token','fixture-only');localStorage.setItem('locale',locale)
   window.EventSource=class{addEventListener(){}close(){}}
   window.helpReads=[];const orig=XMLHttpRequest.prototype.open
   XMLHttpRequest.prototype.open=function(method,url,...rest){
    if(new URL(url,location.href).pathname.startsWith('/api/help/articles/')){
     const read={done:false};window.helpReads.push(read);this.addEventListener('loadend',()=>read.done=true,{once:true})
    }
    return orig.call(this,method,url,...rest)
   }
  },locale)
  page.on('pageerror',e=>faults.push(e.message))
  await page.routeWebSocket('**/*',s=>s.close())
  await page.route('**/*',async rt=>{
   const req=rt.request(),u=new URL(req.url()), p=u.pathname
   if(u.origin!==origin){blocked.push(u.origin);return rt.abort()}
   if(req.method()!=='GET'){writes.push(req.method()+' '+p);return rt.abort()}
   if(!p.startsWith('/api/')){
    const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
    return file.startsWith(dist+path.sep)?rt.fulfill({path:file}):rt.abort()
   }
   const ok=data=>rt.fulfill({json:{code:200,data}})
   if(p==='/api/users/profile')return ok({id:44,role,username:'Fixture'})
   if(p==='/api/help/categories')return ok([{id:9,name:'Fixture category'}])
   if(p==='/api/help/articles'){lists.push(u.search);return ok(list)}
   if(p.startsWith('/api/help/articles/')){
    const slug=p.split('/').at(-1), c=gate();holds.push(c);details.push([slug,u.searchParams.get('inc')])
    const status=await c.promise;if(page.isClosed())return
    if(status==='omitted')return rt.fulfill({json:{code:200,message:'Success'}})
    if(status==='null')return ok(null)
    return status===200?ok(list.find(a=>a.slug===slug)):rt.fulfill({status,json:{code:503,message:'Fixture detail unavailable'}})
   }
   return ok(p.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(p)?0:[])
  })
  await page.goto(origin+base,{waitUntil:'domcontentloaded'});await listReady();await click('alpha')
  if(name==='single and back'){
   await reply(0);await article('alpha');await detail.getByRole('button').first().click();await listReady()
  }else if(name==='leave section' || name==='leave and return'){
   await nav('faq');await page.locator('#faq').waitFor()
   if(name==='leave and return'){await nav('articles');await listReady()}
   await reply(0)
   if(!after)await article('alpha');else if(name==='leave and return')await listReady();else await page.locator('#faq').waitFor()
  }else if(name==='failure after prior detail'){
   await reply(0);await article('alpha');await detail.getByRole('button').first().click();await listReady()
   await click('beta');await reply(1,503);await listReady()
   assert.equal(await detail.count(),0)
   if(after)await alert.waitFor();else assert.equal(await alert.count(),0)
  }else if(name==='missing omitted' || name==='missing null'){
   await reply(0,name==='missing omitted'?'omitted':'null')
   if(after){await listReady();await alert.waitFor()}
   else if(name==='missing omitted'){await detail.waitFor();assert.equal((await detail.getByRole('heading').innerText()).trim(),'')}
   else{assert.equal(await area.count(),0);assert.equal(await detail.count(),0)}
  }else if(name==='revisit'){
   await changeRoute('/student/courses');await page.waitForURL('**/student/courses');await frames()
   await changeRoute(base);await listReady();await click('beta');await reply(1);await article('beta')
   await reply(0);await article(after?'beta':'alpha')
  }else{
   await click('beta')
   if(name==='older finishes first'){
    await reply(0);if(after)await listReady();else await article('alpha')
    await reply(1);await article('beta')
   }else if(name==='current failure and retry'){
    await reply(1,503);await listReady()
    if(after)await alert.waitFor();else assert.equal(await alert.count(),0)
    await reply(0)
    if(after){await alert.waitFor();await click('beta')}
    else{await article('alpha');await detail.getByRole('button').first().click();await click('beta')}
    await reply(2);await article('beta')
   }else{
    await reply(1);await article('beta');await reply(0,name==='old failure'?503:200)
    await article(after||name==='old failure'?'beta':'alpha')
    assert.equal(await alert.count(),0)
   }
  }
  assert.deepEqual(writes,[]);assert.deepEqual(blocked,[])
  if(after||!['old failure','current failure and retry','failure after prior detail'].includes(name))assert.deepEqual(faults,[])
  assert.equal(lists.length,name==='revisit'?2:1)
  const n=name==='current failure and retry'?3:['single and back','leave section','leave and return','missing omitted','missing null'].includes(name)?1:2
  assert.equal(details.length,n)
  console.log(JSON.stringify({mode,name,role,locale,detailGETs:details,listGETs:lists.length,writes,uncaught:faults.length}))
 }finally{holds.forEach(c=>c.resolve(200));await page.close()}
}
;(async()=>{
 const exe=process.env.CHROMIUM_EXECUTABLE
 const binary=!exe && (await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,args:binary?.args,executablePath:exe||await binary.executablePath()})
 try{for(const [name,role,locale] of [['late A','STUDENT'],['single and back','TEACHER'],['late A','ADMIN','zh-CN'],['older finishes first','TEACHER'],['old failure','ADMIN'],['current failure and retry','STUDENT'],['current failure and retry','TEACHER','zh-CN'],['leave section','STUDENT'],['leave and return','ADMIN'],['revisit','STUDENT'],['missing omitted','STUDENT'],['missing null','TEACHER'],['failure after prior detail','TEACHER']]){
  if(process.env.ONLY_CASE && !new RegExp(process.env.ONLY_CASE).test(name))continue
  if(scope==='--smoke'&&!['late A','current failure and retry','leave and return'].includes(name))continue
  await run(b,name,role,locale||'en-US')
 }}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
