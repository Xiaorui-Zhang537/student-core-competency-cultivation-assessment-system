// node post_pr8_admin_lesson_resources.cjs DIST before|after [single scenario]
// 'before' is the post-PR8 baseline, which already ignores late material responses.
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
  page.setDefaultTimeout(20000)
  const requests=[], writes=[],errors=[],external=[],pending=[]
  await page.addInitScript(({scenario})=>{
   window.playerEvents=[];window.libraryScripts=[]
   const proto=HTMLMediaElement.prototype, native=proto.canPlayType
   proto.canPlayType=function(type){return type==='application/vnd.apple.mpegurl'?(scenario==='native'?'probably':''):native.call(this,type)}
   window.fixtureHls=class{
     static isSupported(){return true}
     loadSource(url){this.url=new URL(url,location.origin).pathname;window.playerEvents.push(['source',this.url])}
     attachMedia(v){this.video=v;window.playerEvents.push(['attach',this.url,v.isConnected]);if(scenario==='failed-attach')throw new Error('fixture player failed')}
     destroy(){window.playerEvents.push(['destroy',this.url])}
   }
   const append=HTMLHeadElement.prototype.appendChild
   HTMLHeadElement.prototype.appendChild=function(node){
      if(node.tagName==='SCRIPT' && String(node.src).includes('/hls.js@')){
        window.libraryScripts.push(node);return node // never sent to the network
      }
      return append.call(this,node)
   }
   if(['media-independent','unmount-active','failed-attach'].includes(scenario))window.Hls=window.fixtureHls

   localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture')
   window.EventSource=class{addEventListener(){}close(){}}
   window.finishedMaterials=0
   const open=XMLHttpRequest.prototype.open
   XMLHttpRequest.prototype.open=function(method,url,...rest){
    if(/\/lessons\/\d+\/materials(?:\?|$)/.test(url))this.addEventListener('loadend',()=>{window.finishedMaterials++},{once:true})
    return open.call(this,method,url,...rest)
   }
  },{scenario})
  page.on('pageerror',e=>errors.push(e.message))
  await page.routeWebSocket('**/*',s=>s.close())
  const isMedia=['media-independent','late-library','unmount-pending','unmount-active','native','failed-attach'].includes(scenario)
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
   if(k.startsWith('/api/fixture/'))return route.fulfill({status:200,contentType:'application/vnd.apple.mpegurl',body:'#EXTM3U\n#EXT-X-ENDLIST\n'})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
   if(k==='/api/lessons/course/51')return ok(lessons.map(l=>({...l,videoUrl:isMedia?('/fixture/'+l.id+'.m3u8'):null})))
   if(k==='/api/assignments'||k==='/api/admin/courses/51/lesson-notes'||k==='/api/admin/ability-reports')return ok({items:[],total:0,totalPages:0,page:1})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  let finished=0
  async function waitReq(i,id){
   const until=Date.now()+20000
   while(!pending[i]&&Date.now()<until)await new Promise(r=>setTimeout(r,10))
   assert.equal(pending[i]?.id,id,'expected material read '+i)
  }
  async function resolve(i,data){
   const route=pending[i].route
   await route.fulfill(data===null?{status:503,json:{message:'fixture'}}:{json:{code:200,data}})
   await page.waitForFunction(n=>window.finishedMaterials===n,++finished)
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  }
  const heading=page.locator('main h4').first(), section=heading.locator('xpath=ancestor::section[1]')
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
  await page.waitForFunction(title=>document.querySelector('main h4')?.textContent===title,titles[0]).catch(async e=>{console.error('Mount diagnostic',page.url(),requests,errors,(await page.locator('body').innerText()).slice(-600));throw e})
  await waitReq(0,301)
  const a1=files('old',2),a2=files('fresh',3),b=files('beta',1)
  const after=mode==='after'
  async function unknown(kind) {
    assert.deepEqual(await rendered(),[])
    assert.equal(await matBlock.locator('h4 + *').count(),0)
    assert.equal(await matBlock.getByRole('button').count(),kind==='error'?1:0)
    assert.equal(await matBlock.getByText('No materials',{exact:true}).count(),0)
    assert.equal(await matBlock.getByRole('status').count(),1)
  }
  let ids=[301,302]
  if(isMedia){
   const events=()=>page.evaluate(()=>window.playerEvents)
   const scripts=()=>page.evaluate(()=>window.libraryScripts.length)
   const attach=logs=>logs.filter(e=>e[0]==='attach').map(e=>e.slice(1))
   const source=i=>'/api/fixture/'+i+'.m3u8'
   const leave=async()=>{await page.getByRole('main').locator('button[aria-pressed]').filter({hasText:/Students|学生/}).click();await section.waitFor({state:'detached'})}
   const fire=async index=>{await page.evaluate(i=>{window.Hls=window.fixtureHls;window.libraryScripts[i].onload()},index); await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))}
   ids=[301]
   if(scenario==='media-independent'){
     assert.deepEqual(attach(await events()),after?[[source(301),true]]:[])
     await resolve(0,a1);await expectRows(a1)
     assert.deepEqual(attach(await events()),[[source(301),true]])
   }else if(scenario==='late-library'){
     await resolve(0,a1);assert.equal(await scripts(),1)
     await pick(1);await waitReq(1,302);await resolve(1,b);ids.push(302)
     assert.equal(await scripts(),after?1:2)
     if(!after)await fire(1)
     await fire(0)
     assert.deepEqual(attach(await events()),after?[[source(302),true]]:[[source(302),true],[source(301),false]])
     assert.deepEqual((await events()).filter(e=>e[0]==='destroy'),after?[]:[['destroy',source(302)]])
   }else if(scenario==='failed-attach'){
     await resolve(0,a1);assert.deepEqual(attach(await events()),[[source(301),true]])
     assert.deepEqual((await events()).filter(e=>e[0]==='destroy'),after?[['destroy',source(301)]]:[])
     await section.getByText(/HLS is not supported/).waitFor()
     await leave()
     assert.equal((await events()).filter(e=>e[0]==='destroy').length,after?1:0)
   }else if(scenario==='native'){
     await resolve(0,a1);assert.equal(await scripts(),0)
     const src=await page.locator('video').getAttribute('src')
     assert.equal(src?new URL(src,origin).pathname:null,after?source(301):null)
   }else if(scenario==='unmount-pending'){
     await resolve(0,a1);assert.equal(await scripts(),1)
     await leave();await fire(0);assert.deepEqual(attach(await events()),after?[]:[[source(301),false]])
   }else{
     await resolve(0,a1);assert.deepEqual(attach(await events()),[[source(301),true]])
     await leave();assert.deepEqual((await events()).filter(e=>e[0]==='destroy'),after?[['destroy',source(301)]]:[])
   }
   console.log(mode,scenario,{libraryRequests:await scripts(),playerEvents:await events()})
  }else if(scenario==='retry-error'||scenario==='retry-invalid'||scenario==='retry-invalid-row'){
   await resolve(0,scenario==='retry-error'?null:scenario==='retry-invalid'?{}:[{}])
   ids=[301]
   if(after){
    await unknown('error');await page.waitForLoadState('networkidle')
    const prior=requests.length
    await matBlock.getByRole('button').evaluate(b=>{b.click();b.click()});await waitReq(1,301);await unknown('loading')
    await resolve(1,a2);await expectRows(a2);ids.push(301)
    assert.deepEqual(requests.slice(prior),['/api/lessons/301/materials'])
   }else{
    assert.equal(await matBlock.getByRole('button').count(),0)
   }
  }else if(scenario==='loading'||scenario==='current-error'||scenario==='current-empty'){
   await resolve(0,a1);await expectRows(a1)
   await pick(1);await waitReq(1,302)
   if(after)await unknown('loading');else await expectRows([])
   await resolve(1,scenario==='current-error'?null:scenario==='current-empty'?[]:b)
   if(after&&scenario==='current-error')await unknown('error');else await expectRows(scenario==='loading'?b:[])
   if(scenario==='current-empty')assert.equal(await matBlock.getByText('No materials',{exact:true}).count(),1)
   await pick(1)
  }else if(scenario==='aba'){
   await pick(1);await waitReq(1,302);await pick(0);await waitReq(2,301);ids.push(301)
   await resolve(2,a2);await expectRows(a2);await resolve(1,b);await expectRows(a2)
   await resolve(0,a1);await expectRows(a2)
  }else{
   await pick(1);await waitReq(1,302);await resolve(1,b);await expectRows(b)
   await resolve(0,scenario==='late-error'?null:a1);await expectRows(b)
  }
  if(!isMedia)assert.equal(await heading.textContent(),titles[ids.at(-1)-301])
  await page.waitForLoadState('networkidle')
  assert.deepEqual(pending.map(p=>p.id),ids)
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[])
  console.log(mode,scenario,JSON.stringify({materialGets:pending.map(x=>x.id),requests:requests.sort(),finalRows:await rendered(),writes,errors}))
 }finally{await page.close()}
}
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 try{for(const s of process.argv[4]?[process.argv[4]]:['late-success','late-error','aba','loading','current-error','current-empty','retry-error','retry-invalid','retry-invalid-row','media-independent','late-library','unmount-pending','unmount-active','native','failed-attach'])await test(browser,s)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
