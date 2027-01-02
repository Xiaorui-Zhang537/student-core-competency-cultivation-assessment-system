// node admin-content-lesson-materials.cjs DIST before|after
// Two synthetic lessons and metadata-only files; all requests intercepted on loopback.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39667'
const titles=['Alpha lesson','Beta lesson']
const lessons=titles.map((title,i)=>({id:301+i,title,orderIndex:i}))
const files=(prefix,n)=>Array.from({length:n},(_,i)=>({id:prefix.charCodeAt(0)*10+i,originalName:prefix+i+'.bin'}))
const names=rows=>rows.map(x=>x.originalName)
async function test(browser,scenario){
 const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}})
 try {
  page.setDefaultTimeout(6000)
  const requests=[], writes=[],errors=[],external=[],pending=[]
  await page.addInitScript(()=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture')
   window.EventSource=class{addEventListener(){}close(){}}
   window.finishedMaterials=0
   const open=XMLHttpRequest.prototype.open
   XMLHttpRequest.prototype.open=function(method,url,...rest){
    if(/\/lessons\/\d+\/materials(?:\?|$)/.test(url))this.addEventListener('loadend',()=>{window.finishedMaterials++},{once:true})
    return open.call(this,method,url,...rest)
   }
  })
  page.on('pageerror',e=>errors.push(e.message))
  await page.routeWebSocket('**/*',s=>s.close())
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'){writes.push(k);return route.abort()}
   if(u.origin!==origin){external.push(k);return route.abort()}
   if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
    return f.startsWith(dist+path.sep)?route.fulfill({path:f}):route.abort()
   }
   requests.push(k+u.search)
   const ok=data=>route.fulfill({json:{code:200,data}})
   const mat=k.match(/^\/api\/lessons\/(301|302)\/materials$/)
   if(mat){pending.push({route,id:+mat[1]});return}
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
   if(k==='/api/lessons/course/51')return ok(lessons)
   if(k==='/api/assignments'||k==='/api/admin/courses/51/lesson-notes'||k==='/api/admin/ability-reports')return ok({items:[],total:0,totalPages:0,page:1})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  let finished=0
  async function waitReq(i,id){
   const until=Date.now()+6000
   while(!pending[i]&&Date.now()<until)await new Promise(r=>setTimeout(r,10))
   assert.equal(pending[i]?.id,id,'expected material read '+i)
  }
  async function resolve(i,data){
   const route=pending[i].route
   await route.fulfill(data===null?{status:503,json:{message:'fixture'}}:{json:{code:200,data}})
   await page.waitForFunction(n=>window.finishedMaterials===n,++finished)
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  }
  const section=page.locator('section.lg\\:col-span-3'), heading=section.locator('h4').first()
  const matBlock=section.locator('h4').nth(2).locator('../..')
  const rendered=()=>matBlock.locator('li .text-sm.font-medium.truncate').allTextContents()
  async function expectRows(expected){
   assert.deepEqual(await rendered(),names(expected))
   assert.equal((await matBlock.locator('h4 + *').first().textContent()).trim(),String(expected.length))
  }
  async function pick(i){
   await page.locator('main aside').getByRole('button',{name:new RegExp(titles[i])}).click()
   assert.equal(await heading.textContent(),titles[i])
  }
  await page.goto(origin+'/admin/courses/51?tab=content',{waitUntil:'domcontentloaded'})
  await heading.getByText(titles[0],{exact:true}).waitFor()
  await waitReq(0,301)
  const a1=files('old',2),a2=files('fresh',3),b=files('beta',1)
  if(scenario==='loading'||scenario==='current-error'||scenario==='current-empty'){
   await resolve(0,a1);await expectRows(a1)
   await pick(1);await waitReq(1,302)
   await expectRows(mode==='before'?a1:[])
   await resolve(1,scenario==='current-error'?null:scenario==='current-empty'?[]:b)
   await expectRows(scenario==='loading'?b:[])
   await pick(1)
  }else if(scenario==='aba'){
   await pick(1);await waitReq(1,302);await pick(0);await waitReq(2,301)
   await resolve(2,a2);await expectRows(a2)
   await resolve(1,b);await expectRows(mode==='before'?b:a2)
   await resolve(0,a1);await expectRows(mode==='before'?a1:a2)
  }else{
   await pick(1);await waitReq(1,302);await resolve(1,b);await expectRows(b)
   const fail=scenario==='late-error'
   await resolve(0,fail?null:a1);await expectRows(mode==='after'?b:fail?[]:a1)
  }
  assert.equal(await heading.textContent(),titles[scenario==='aba'?0:1])
  await page.waitForLoadState('networkidle')
  assert.deepEqual(pending.map(p=>p.id),scenario==='aba'?[301,302,301]:[301,302])
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[])
  console.log(mode,scenario,JSON.stringify({materialGets:pending.map(x=>x.id),requests:requests.sort(),finalRows:await rendered(),writes,errors}))
 }finally{await page.close()}
}
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 try{for(const s of ['late-success','late-error','aba','loading','current-error','current-empty'])await test(browser,s)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
