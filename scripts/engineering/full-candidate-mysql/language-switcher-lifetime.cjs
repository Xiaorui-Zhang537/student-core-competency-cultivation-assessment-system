// Exercise real public and account layouts inside one document. Synthetic navigation only.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [bundle, version] = process.argv.slice(2)
assert(['before','after'].includes(version))
const dist = path.resolve(bundle), origin='http://127.0.0.1:39814'
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
 try{
  const page=await browser.newPage({viewport:{width:1400,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
  page.setDefaultTimeout(12000)
  const writes=[],errors=[],api=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',route=>{
   const u=new URL(route.request().url())
   if(route.request().method()!=='GET'){writes.push(u.pathname);return route.abort()}
   if(u.origin!==origin)return route.abort()
   if(u.pathname.startsWith('/api/')){
    api.push(u.pathname)
    const data=u.pathname==='/api/users/profile'?{id:71,username:'fixture-teacher',role:'TEACHER'}:
     u.pathname.includes('unread/count')?0:[]
    return route.fulfill({json:{code:200,data}})
   }
   const file=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html')
   return file.startsWith(dist+path.sep)?route.fulfill({path:file}).catch(()=>route.abort()):route.abort()
  })
  await page.addInitScript(()=>{
   localStorage.setItem('locale','en-US')
   const type='ui:close-topbar-popovers', handlers=new Map(),add=window.addEventListener,remove=window.removeEventListener
   let calls=0
   window.addEventListener=function(t,fn,...rest){
    if(t!==type)return add.call(this,t,fn,...rest)
    if(!handlers.has(fn))handlers.set(fn,function(...args){calls++;return fn.apply(this,args)})
    return add.call(this,t,handlers.get(fn),...rest)
   }
   window.removeEventListener=function(t,fn,...rest){
    if(t!==type||!handlers.has(fn))return remove.call(this,t,fn,...rest)
    const actual=handlers.get(fn);handlers.delete(fn);return remove.call(this,t,actual,...rest)
   }
   window.probeClose=()=>{
    const n=handlers.size,prev=calls;window.dispatchEvent(new CustomEvent(type));return {active:n,called:calls-prev}
   }
  })
  await page.goto(origin+'/auth/forgot-password',{waitUntil:'domcontentloaded'})
  const lang=page.locator('nav button[title="Language"],nav button[title="语言"]'), english=page.getByRole('button',{name:/^English/}),chinese=page.getByRole('button',{name:/^中文（简体）/})
  const idle=[],opened=[]
  for(let i=0;i<6;i++){
   await lang.waitFor()
   idle.push(await page.evaluate(()=>window.probeClose()))
   await lang.click();await english.waitFor()
   opened.push(await page.evaluate(()=>window.probeClose()))
   await english.waitFor({state:'hidden'})
   await lang.click();await english.waitFor();await lang.click();await english.waitFor({state:'hidden'})
   if(i===0){
    await lang.click();await chinese.click();await page.waitForFunction(()=>localStorage.getItem('locale')==='zh-CN')
    assert.equal((await lang.innerText()).trim(),'中文')
    await lang.click();await english.click();await page.waitForFunction(()=>localStorage.getItem('locale')==='en-US')
    assert.equal((await lang.innerText()).trim(),'EN')
   }
   if(i===5)break
   const toHome=i%2===0
   if(toHome)await page.locator('nav button[title="返回首页"]').click()
   else await page.goBack()
   await page.waitForURL(origin+(toHome?'/':'/auth/forgot-password'))
   await page.locator(toHome?'nav button[title="Try now"]':'nav button[title="返回首页"]').waitFor()
  }
  // Back while the language menu is still open: no outside click may hide it before teardown.
  await lang.click();await english.waitFor();await page.goBack();await page.waitForURL(origin+'/auth/forgot-password')
  await page.locator('nav button[title="返回首页"]').waitFor()
  const afterLeavingOpen=await page.evaluate(()=>window.probeClose())
  assert.deepEqual(afterLeavingOpen,version==='after'?{active:0,called:0}:{active:7,called:7})
  const same=xs=>xs.map((n)=>({active:n,called:n}))
  assert.deepEqual(idle,same(version==='after'?[0,0,0,0,0,0]:[1,2,3,4,5,6]))
  assert.deepEqual(opened,same(version==='after'?[1,1,1,1,1,1]:[1,2,3,4,5,6]))
  assert.deepEqual(api,[])
  // In a role layout the app itself sends the same event on Escape or opening a sibling popover.
  await page.addInitScript(()=>{localStorage.setItem('token','synthetic-teacher');window.EventSource=class{addEventListener(){}close(){}}})
  await page.goto(origin+'/teacher/profile/basic',{waitUntil:'domcontentloaded'})
  const teacherLang=page.locator('button[title="Language"]')
  const cursor=page.getByRole('button',{name:'Cursor Trail',exact:true})
  await teacherLang.click();await english.waitFor();await page.keyboard.press('Escape')
  await english.waitFor({state:'hidden'})
  await teacherLang.click();await english.waitFor();await cursor.click()
  await english.waitFor({state:'hidden'})
  const smooth=page.getByRole('button',{name:'Smooth Cursor',exact:true})
  await smooth.waitFor();await page.keyboard.press('Escape');await smooth.waitFor({state:'hidden'})
  assert(api.includes('/api/users/profile'))
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS '+version,JSON.stringify({idle,opened,afterLeavingOpen,localeRoundTrip:true,teacherEscapeAndSibling:true,api,writes,errors}))
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
