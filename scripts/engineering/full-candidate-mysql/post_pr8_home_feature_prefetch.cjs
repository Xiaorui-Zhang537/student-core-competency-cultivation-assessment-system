// Actual compiled public home, no authentication or external services. Unique JPG file lengths are
// uncompressed asset payload bytes, not network latency or cached-transfer estimates.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode,report]=process.argv.slice(2),after=mode==='after',dist=path.resolve(bundle),origin='http://127.0.0.1:39147'
assert(['before','after'].includes(mode)&&report)
const feature=/^\/home\/apps\/[1-5](?:_dark)?\.jpg$/,file=(i,dark=false)=>'/home/apps/'+i+(dark?'_dark':'')+'.jpg'
const alts=['Dimension example 1','Courses overview','AI overview','Community overview','Chat overview']
const titles=['Assessment and learner profile','Courses and assignments loop','AI grading and insights','Community and collaboration','Chat and notifications']
const steps='#features .feature-step button',img='#features img',themes='nav button[title="Toggle Theme"]'
const all=(d=false)=>[1,2,3,4,5].map(i=>file(i,d))
async function open(browser,width,height,kind='normal',motion='reduce',mobile=false){
 const ctx=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:width<600,deviceScaleFactor:1,colorScheme:'light',reducedMotion:motion,serviceWorkers:'block'})
 const p=await ctx.newPage(),assets=[],bodies=[],denied=[],errors=[];p.setDefaultTimeout(18000)
 p.on('pageerror',e=>errors.push(e.message))
 if(kind==='cold')p.on('requestfinished',async req=>{
  const k=new URL(req.url()).pathname
  if(feature.test(k))try{const r=await req.response();if(r?.status()===200){const bytes=(await r.body()).length;bodies.push({k,bytes})}}catch{}
 })
 // No real endpoints are contacted; only serve the production build and synthetic, read-only API replies.
 await p.routeWebSocket('**/*',ws=>ws.close())
 await p.route('**/*',r=>{
  const req=r.request(),u=new URL(req.url()),k=decodeURIComponent(u.pathname)
  if(req.method()==='GET'&&u.hostname==='api.dicebear.com'&&/^\/7\.x\/[a-z-]+\/png$/.test(k)){
   // Guest testimonial avatars otherwise call a third party. Fulfil a local 1x1 PNG.
   return r.fulfill({contentType:'image/png',headers:{'access-control-allow-origin':'*'},body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1sAAAAASUVORK5CYII=','base64')})
  }
  if(req.method()==='GET'&&['api.iconify.design','api.simplesvg.com','api.unisvg.com'].includes(u.hostname)&&/^\/[a-z0-9-]+\.json$/.test(k)){
   return r.fulfill({headers:{'access-control-allow-origin':'*'},json:{prefix:k.slice(1,-5),icons:{},not_found:(u.searchParams.get('icons')||'').split(',')}})
  }
  if(u.origin!==origin||req.method()!=='GET'){denied.push(req.method()+' '+u.origin+k);return r.abort()}
  if(k.startsWith('/api/'))return r.fulfill({json:{code:200,data:{}}})
  const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
  if(!f.startsWith(dist+path.sep)||!fs.existsSync(f))return r.fulfill({status:404,body:''})
  if(feature.test(k))assets.push(k)
  return r.fulfill({path:f})
 })
 await p.addInitScript(kind=>{
  localStorage.setItem('locale','en-US'); localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none')
  if(kind==='fallback')window.IntersectionObserver=undefined
  if(kind==='depart'){
   const wait=[],obs=[],featureSrc=[];window.featureTest={wait,obs,featureSrc}
   window.requestIdleCallback=cb=>(wait.push(cb),wait.length)
   const Native=window.IntersectionObserver
   window.IntersectionObserver=class extends Native{
    constructor(cb,opts){super(cb,opts);this.cb=cb}
    observe(target){if(target.querySelector('.feature-step')&&target.firstElementChild?.classList.contains('grid')){this.target=target;obs.push(this)}super.observe(target)}
    disconnect(){this.disconnected=true;super.disconnect()}
   }
   const NativeImage=window.Image
   window.Image=class extends NativeImage{set src(v){if(/^\/home\/apps\//.test(v))featureSrc.push(v);super.src=v}get src(){return super.src}}
  }
 },kind)
 await p.goto(origin+'/',{waitUntil:'domcontentloaded',timeout:90000})
 await p.locator(steps).first().waitFor({state:'attached',timeout:90000})
 return {p,ctx,assets,bodies,errors,denied,async stop(){await ctx.close();assert.deepEqual(denied,[],'No unexpected requests; all known third-party assets locally stubbed');assert.deepEqual(errors,[],'No page errors')}}
}
const unique=a=>[...new Set(a)].sort(),sum=a=>a.reduce((n,k)=>n+fs.statSync(path.join(dist,k)).size,0)
async function idle(p){await p.waitForTimeout(1500);await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))}
async function state(p,i,dark=false){
 const src=file(i,dark)
 await p.waitForFunction(({img,src})=>{const x=document.querySelector(img);return x&&x.getAttribute('src')===src&&x.complete&&x.naturalWidth>0},{img,src},{timeout:18000}).catch(async e=>{console.error('Preview mismatch',src,await p.locator(img).evaluateAll(a=>a.map(x=>[x.getAttribute('src'),x.alt,x.naturalWidth])),await p.locator('#features .tabular-nums').innerText(),await p.evaluate(()=>scrollY));throw e})
 const got=await p.locator(img).evaluate(async x=>{await x.decode();return {src:x.getAttribute('src'),alt:x.alt,width:x.naturalWidth,height:x.naturalHeight,lazy:x.loading,shown:document.querySelector('#features .tabular-nums')?.textContent.trim().replace(/\s+/g,' '),title:document.querySelector('#features .feature-step.panel-v2-primary .font-semibold')?.textContent.trim()}})
 assert.equal(got.src,src);assert.equal(got.alt,alts[i-1]);assert.equal(got.title,titles[i-1]);assert.equal(got.lazy,'lazy');assert.equal(got.shown,i+' / 5');assert(got.width>0&&got.height>0);return got
}
async function near(p){
 const y=await p.locator(steps).first().evaluate(el=>Math.max(0,el.getBoundingClientRect().top+scrollY-innerHeight*.62))
 await p.evaluate(y=>window.scrollTo({top:y,behavior:'instant'}),y)
 await p.waitForFunction(s=>document.querySelector(s).getBoundingClientRect().top < innerHeight,steps)
}
async function until(check,label){let attempts=0;while(!check()&&attempts++<150)await new Promise(r=>setTimeout(r,80));assert(check(),label)}
async function cold(browser,w,h,mobile=false){
 const s=await open(browser,w,h,'cold','reduce',mobile);const {p,assets,bodies}=s
 try{
  await idle(p)
  const geometry=await p.evaluate(sel=>{const y=document.querySelector(sel).getBoundingClientRect().top;const hero=document.querySelector('h1');return {y:Math.round(y),scroll:Math.round(scrollY),viewport:innerHeight,layoutViewport:document.documentElement.clientHeight,visualViewport:Math.round(window.visualViewport?.height||innerHeight),hero:hero.textContent.trim(),heroTop:Math.round(hero.getBoundingClientRect().top)}},steps)
  assert.equal(geometry.scroll,0);if(!mobile)assert(geometry.y>geometry.viewport+64,JSON.stringify(geometry));assert(geometry.hero&&geometry.heroTop<h)
  if(!after)await until(()=>unique(assets).length===5,'baseline cold idle all five assets')
  await until(()=>bodies.length===assets.length,'all cold JPG response bodies measured')
  const requested=assets.slice(),names=unique(requested),responseBytes=bodies.reduce((n,r)=>n+r.bytes,0)
  assert.deepEqual(bodies.map(x=>x.k).sort(),requested.slice().sort())
  for(const {k,bytes} of bodies)assert.equal(bytes,fs.statSync(path.join(dist,k)).size,'raw response exactly matches the release JPG')
  assert.equal(responseBytes,sum(requested))
  const nearAtRest=geometry.y<=Math.max(geometry.viewport,geometry.layoutViewport,geometry.visualViewport)+64
  if(after)assert(names.every(x=>x===file(1)||(nearAtRest&&x===file(2))),JSON.stringify({names,geometry}));else assert.deepEqual(names,all())
  const cold={names,uniqueBytes:sum(names),requests:requested.length,finishedResponses:bodies.length,requestedRawBytes:responseBytes,geometry}
  await near(p)
  await until(()=>assets.includes(file(1))&&assets.includes(file(2)),'entered section should warm neighbour')
  const entered=unique(assets)
  if(after)assert.deepEqual(entered,[file(1),file(2)])
  const first=await state(p,1)
  console.log(JSON.stringify({mode,w,h,mobile,cold,entered}))
  return {cold,entered,first}
 }finally{await s.stop()}
}
async function themeAtRest(browser){
 const s=await open(browser,1440,900),{p,assets}=s
 try{
  await idle(p);await p.locator(themes).click();await p.waitForFunction(()=>document.documentElement.classList.contains('dark'))
  await idle(p)
  if(!after)await until(()=>all(true).every(x=>assets.includes(x)),'baseline warmed whole dark set out of view')
  const dark=unique(assets.filter(k=>k.endsWith('_dark.jpg')))
  if(after)assert(dark.every(k=>k===file(1,true)),'offscreen theme switch must not warm neighbours');else assert.deepEqual(dark,all(true))
  await near(p);await until(()=>assets.includes(file(2,true)),'dark neighbour on entry')
  const entered=unique(assets.filter(k=>k.endsWith('_dark.jpg')))
  if(after)assert.deepEqual(entered,[file(1,true),file(2,true)])
  return {dark,entered,shown:await state(p,1,true)}
 }finally{await s.stop()}
}
async function interaction(browser,w,h,kind='normal'){
 const s=await open(browser,w,h,kind,'reduce',w<600);const {p,assets}=s
 try{
  await near(p);const checks=[await state(p,1)]
  const activate=loc=>w<600?loc.tap():loc.click()
  const select=async i=>{await activate(p.locator(steps).nth(i-1));checks.push(await state(p,i,false))}
  for(const i of [2,3,4,5])await select(i)
  await activate(p.locator(themes));checks.push(await state(p,5,true))
  // Three keyboard activations through real buttons without waiting for any transition.
  await p.locator(steps).nth(1).press('Enter');await p.locator(steps).nth(3).press('Enter');await p.locator(steps).nth(2).press('Enter')
  checks.push(await state(p,3,true));await activate(p.locator(themes));checks.push(await state(p,3,false))
  return checks
 }finally{await s.stop()}
}
async function normalScroll(browser){
 const s=await open(browser,1440,900,'normal','no-preference'),{p}=s
 try{
  const spacer=p.locator('#features .pin-spacer').first();await spacer.waitFor({state:'attached'})
  const start=await spacer.evaluate(e=>e.getBoundingClientRect().top+scrollY-96)
  const checks=[]
  for(const i of [2,4]){
   await p.evaluate(({y})=>window.scrollTo({top:y,behavior:'instant'}),{y:start+(i-.5)*900*.85})
   checks.push(await state(p,i))
  }
  return checks
 }finally{await s.stop()}
}
async function departure(browser){
 const s=await open(browser,1440,900,'depart'),{p}=s
 try{
  await p.locator('.heroCtaBtn').first().click({force:true})
  await p.waitForURL('**/auth/login');await p.waitForFunction(()=>!document.querySelector('#features'))
  const x=await p.evaluate(()=>{
   const t=window.featureTest,n=t.featureSrc.length
   for(const o of t.obs)o.cb([{target:o.target,isIntersecting:true}],o)
   for(const cb of t.wait.splice(0))cb({didTimeout:true,timeRemaining:()=>0})
   return {observers:t.obs.length,disconnected:t.obs.every(o=>o.disconnected),postLeave:t.featureSrc.slice(n)}
  })
  if(after){assert.equal(x.observers,1);assert(x.disconnected);assert.deepEqual(x.postLeave,[])}else{assert(x.postLeave.includes(file(5)))}
  return x
 }finally{await s.stop()}
}
;(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const out={cold:[],controls:{},scroll:null,departure:null}
  for(const [w,h,mobile] of [[1440,900,false],[390,780,false],[1280,500,false],[390,780,true]])out.cold.push(await cold(b,w,h,mobile))
  for(const [name,w,h,kind] of [['desktop',1440,900,'normal'],['mobile',390,780,'normal'],['noObserver',1440,900,'fallback']])out.controls[name]=await interaction(b,w,h,kind)
  out.theme=await themeAtRest(b);out.scroll=await normalScroll(b);out.departure=await departure(b)
  if(after){
   const prev=JSON.parse(fs.readFileSync(report));for(let i=0;i<out.cold.length;i++){const cur=out.cold[i],old=prev.cold[i];assert(cur.cold.uniqueBytes<old.cold.uniqueBytes);assert(cur.cold.requestedRawBytes<old.cold.requestedRawBytes);assert.deepEqual(cur.first,old.first);assert.equal(cur.cold.geometry.hero,old.cold.geometry.hero);assert(Math.abs(cur.cold.geometry.y-old.cold.geometry.y)<=2);assert(Math.abs(cur.cold.geometry.heroTop-old.cold.geometry.heroTop)<=2)}assert.deepEqual(out.theme.shown,prev.theme.shown);assert.deepEqual(out.controls,prev.controls);assert.deepEqual(out.scroll,prev.scroll)
  }else fs.writeFileSync(report,JSON.stringify(out))
  console.log(JSON.stringify({mode,pairedViewports:out.cold.length,decodedControlStates:Object.fromEntries(Object.entries(out.controls).map(([k,v])=>[k,v.length])),darkIdleFiles:out.theme.dark,decodedScrollStates:out.scroll.length,departure:out.departure}))
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
