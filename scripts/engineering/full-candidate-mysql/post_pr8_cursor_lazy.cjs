// Normal student Help route + layout settings. Sizes are bytes of requested built files, not network timings.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),z=require('node:zlib')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const [bundle,mode,report]=process.argv.slice(2),dist=path.resolve(bundle),after=mode==='after',origin='http://127.0.0.1:49120'
assert(['before','after'].includes(mode));assert(report,'path for paired baseline measurement')
function gate(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const names={fluid:'Fluid Cursor',smooth:'Smooth Cursor',tailed:'Tailed Cursor',off:'Off'}
const modeOf=p=>/\/(Fluid|Smooth|Tailed)Cursor-[^/]+\.js$/.exec(p)?.[1]?.toLowerCase()
async function run(browser,rapid=false){
 const p=await browser.newPage({viewport:{width:1200,height:720},deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'})
 p.setDefaultTimeout(30000)
 const assets=new Map(),faults=[],foreign=[],writes=[],loads=[],held=gate(),release=gate()
 await p.addInitScript(()=>{
   localStorage.setItem('token','synthetic-only');localStorage.setItem('locale','en-US')
   window.EventSource=class{addEventListener(){}close(){}}
   // Observe real GPU draw calls without substituting a renderer.
   window.detachedDraws=0;window.drawCounts=new WeakMap()
   for(const proto of [window.WebGLRenderingContext?.prototype,window.WebGL2RenderingContext?.prototype].filter(Boolean)){
     for(const key of ['drawArrays','drawElements']){
       const raw=proto[key]
       proto[key]=function(...args){const c=this.canvas;window.drawCounts.set(c,(window.drawCounts.get(c)||0)+1)
         if(c.dataset.cursorFixture==='true'&&!c.isConnected)++window.detachedDraws
         return raw.apply(this,args)}
     }
   }
 })
 p.on('pageerror',e=>faults.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
 await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname
   if(u.origin!==origin){foreign.push(u.origin);return r.abort()}
   if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
   if(k.startsWith('/api/')){
     const data=k==='/api/users/profile'?{id:33,role:'STUDENT',username:'Fixture'}:k.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(k)?0:[]
     return r.fulfill({json:{code:200,data}})
   }
   const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');if(!f.startsWith(dist+path.sep))return r.abort()
   if(/\.(js|css)$/.test(k))assets.set(k,fs.readFileSync(f))
   const m=modeOf(k);if(m){loads.push(m);if(rapid&&m==='fluid'){held.resolve();await release.promise}}
   return r.fulfill({path:f})
 })
 const menu=p.getByRole('button',{name:'Cursor Trail',exact:true})
 const press=async el=>{await el.waitFor({state:'visible'});await el.evaluate(x=>x.click())}
 const choose=async key=>{await press(menu);await press(p.getByRole('button',{name:names[key],exact:true}));await p.waitForFunction(k=>localStorage.getItem('cursorTrailMode')===k,key)}
 const selectors={fluid:'#fluid',smooth:'.smooth-cursor-wrap',tailed:'div.pointer-events-none.fixed.inset-0.z-50 > div.pointer-events-none.fixed.inset-0.z-50 > canvas'}
 const none=async()=>{for(const s of Object.values(selectors))assert.equal(await p.locator(s).count(),0);assert.equal(await p.locator('html.cursor-none').count(),0)}
 const frames=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))))
 try{
  await p.goto(origin+'/student/help',{waitUntil:'networkidle'});await menu.waitFor();await none()
  assert.deepEqual(loads,[])
  const body=[...assets.values()].map(v=>v.toString()).join('\n')
  for(const sig of ['smooth-cursor-wrap','uEnableFade','colorUpdateSpeed'])assert.equal(body.includes(sig),!after,sig)
  const summary={requests:assets.size,bytes:[...assets.values()].reduce((a,x)=>a+x.length,0),gzip:[...assets.values()].reduce((a,x)=>a+z.gzipSync(x).length,0)}
  if(!rapid){
    if(after){const old=JSON.parse(fs.readFileSync(report));assert.ok(old.bytes-summary.bytes>12000);assert.ok(old.gzip-summary.gzip>2500);console.log({old,current:summary})}else{fs.writeFileSync(report,JSON.stringify(summary));console.log({old:summary})}
    const seen=[]
    for(const k of ['smooth','fluid','tailed','smooth']){
      await choose(k);const el=p.locator(selectors[k]);await el.waitFor({state:'attached'});await p.mouse.move(130,150)
      if(k==='smooth'){await p.waitForFunction(()=>/translate3d\(/.test(document.querySelector('.smooth-cursor-wrap')?.style.transform||''));assert.equal(await p.locator('html.cursor-none').count(),1)}
      else{await el.evaluate(c=>c.dataset.cursorFixture='true');await p.waitForFunction(sel=>window.drawCounts.get(document.querySelector(sel))>0,selectors[k])}
      if(!seen.includes(k))seen.push(k)
      if(after)assert.deepEqual(loads,seen)
      await choose('off');await frames();await none();assert.equal(await p.evaluate(()=>window.detachedDraws),0)
    }
  }else{
    await choose('fluid')
    if(after)await Promise.race([held.promise,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('fluid not requested')),10000);t.unref()})])
    await choose('off');await none();release.resolve();await p.waitForLoadState('networkidle');await frames();await none()
    await choose('smooth');await p.locator(selectors.smooth).waitFor({state:'attached'});await p.mouse.move(151,136);await p.waitForFunction(()=>document.documentElement.classList.contains('cursor-none')&&document.querySelector('.smooth-cursor-wrap')?.style.transform.includes('translate3d'));await choose('off');await frames();await none()
    if(after)assert.deepEqual(loads,['fluid','smooth'])
  }
  assert.deepEqual(faults,[]);assert.deepEqual(foreign,[]);assert.deepEqual(writes,[])
  console.log(JSON.stringify({mode,rapid,initial:summary,modeChunks:loads,uncaught:0,detachedDraws:0}))
 }finally{release.resolve();await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:[...JSON.parse(process.env.CHROMIUM_EXTRA_ARGS||'[]'),'--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});try{await run(b);await run(b,true)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
