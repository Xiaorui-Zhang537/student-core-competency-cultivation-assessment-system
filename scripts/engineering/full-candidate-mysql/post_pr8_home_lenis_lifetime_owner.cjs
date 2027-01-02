// Normal, compiled guest home -> login navigation. Timing controller delays the real lazy bundle;
// no bundle, Vue code, Lenis constructor or routing implementation is replaced.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode]=process.argv.slice(2),after=mode==='after',dist=path.resolve(bundle),origin='http://127.0.0.1:39147'
assert(['before','after'].includes(mode)&&fs.existsSync(path.join(dist,'index.html')))
const motion=/^\/assets\/vendor-motion-[^/]+\.js$/
function deferred(){let release;const promise=new Promise(r=>release=r);return {promise,release}}
async function run(browser,kind){
 const delayed=kind==='abandon', reduced=kind==='reduced'
 const ctx=await browser.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1,colorScheme:'light',reducedMotion:reduced?'reduce':'no-preference',serviceWorkers:'block'})
 const p=await ctx.newPage(),observed=deferred(),release=deferred(),motionUrls=new Set(),denied=[],errors=[]
 p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message))
 await p.routeWebSocket('**/*',ws=>ws.close())
 await p.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),k=decodeURIComponent(u.pathname)
   if(req.method()==='GET'&&u.hostname==='api.dicebear.com'&&/^\/7\.x\/[a-z-]+\/png$/.test(k))return route.fulfill({contentType:'image/png',headers:{'access-control-allow-origin':'*'},body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1sAAAAASUVORK5CYII=','base64')})
   if(req.method()==='GET'&&['api.iconify.design','api.simplesvg.com','api.unisvg.com'].includes(u.hostname)&&/^\/[a-z0-9-]+\.json$/.test(k))return route.fulfill({headers:{'access-control-allow-origin':'*'},json:{prefix:k.slice(1,-5),icons:{},not_found:(u.searchParams.get('icons')||'').split(',')}})
   if(u.origin!==origin||req.method()!=='GET'){denied.push(req.method()+' '+u.origin+k);return route.abort()}
   if(k.startsWith('/api/'))return route.fulfill({json:{code:200,data:{}}})
   const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
   if(!f.startsWith(dist+path.sep)||!fs.existsSync(f))return route.fulfill({status:404,body:''})
   if(/(?:AuthLayout|LoginView|vendor-motion)/.test(k)) console.log('ROUTE',kind,k);
   if(motion.test(k)){
     motionUrls.add(u.href);observed.release()
     if(delayed)await release.promise
   }
   return route.fulfill({path:f})
 })
 await p.addInitScript(()=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none')
   // The real application assigns Lenis to its documented debugging slot after scheduling the first RAF.
   // Observe that assignment and actual calls, always forwarding to the original instance/method, including destroy().
   const state=window.routeLenisProbe={instances:[],doc:Math.random().toString(36)}
   let active
   Object.defineProperty(window,'__lenis',{configurable:true,get(){return active},set(instance){
     active=instance
     if(!instance||typeof instance.raf!=='function')return
     const s={path:location.pathname,frames:{},destroy:0};state.instances.push(s)
     const raf=instance.raf,destroy=instance.destroy
     instance.raf=function(...a){const p=location.pathname;s.frames[p]=(s.frames[p]||0)+1;return raf.apply(this,a)}
     instance.destroy=function(...a){s.destroy++;return destroy.apply(this,a)}
   }})
 })
 const frames=n=>p.evaluate(async n=>{for(let i=0;i<n;i++)await new Promise(r=>requestAnimationFrame(r))},n)
 const snapshot=()=>p.evaluate(()=>({path:location.pathname,doc:window.routeLenisProbe.doc,instances:window.routeLenisProbe.instances,global:!!window.__lenis,rootLenis:document.documentElement.classList.contains('lenis')}))
 const home=async()=>{await p.locator('.heroCtaBtn').first().waitFor({state:'attached',timeout:30000});await p.locator('#features').waitFor({state:'attached',timeout:20000})}
 const leave=async()=>{await p.locator('.heroCtaBtn').first().press('Enter');await p.waitForURL('**/auth/login',{waitUntil:'commit'});await p.waitForFunction(()=>!document.querySelector('#features'))}
 try{
   await p.goto(origin+'/',{waitUntil:'domcontentloaded',timeout:30000});await home()
   const initial=await snapshot()
   if(delayed){
     // Never hang if a build no longer has this optional lazy chunk.
     await Promise.race([observed.promise,new Promise((_,rej)=>{const t=setTimeout(()=>rej(Error('No vendor-motion request before navigation')),10000);t.unref()})])
     assert.equal(initial.instances.length,0,'home must mount before motion resolves')
     await leave();assert.equal((await snapshot()).instances.length,0)
     release.release()
     // Join evaluation of the already-requested real bundle (same URL, same module cache).
     await p.evaluate(urls=>Promise.all(urls.map(url=>import(url))).then(()=>null),[...motionUrls])
     await frames(10)
     const x=await snapshot()
     console.log('OBSERVE',kind,JSON.stringify(x))
     assert.equal(x.doc,initial.doc,'same SPA document')
     assert.equal(x.path,'/auth/login')
     assert.equal(x.instances.length,after?0:1)
     assert.equal(x.global,!after);assert.equal(x.rootLenis,!after)
     if(!after)assert((x.instances[0].frames['/auth/login']||0)>=3,'late real Lenis frames on login')
     // The real router intentionally reloads the document on Login -> Home.
     await p.goBack({waitUntil:'commit'})
     await p.waitForFunction(d=>window.routeLenisProbe?.doc!==d&&window.routeLenisProbe?.instances.length===1&&!!window.__lenis,initial.doc)
     await home();await frames(5)
     const y=await snapshot();assert.equal(y.path,'/');assert.notEqual(y.doc,initial.doc)
     assert(y.global&&y.rootLenis&&y.instances.length===1&&(y.instances[0].frames['/']||0)>=3)
     console.log('PASS',mode,'real return/reload healthy single Lenis')
   }else if(kind==='other-debug-owner'){
     await p.waitForFunction(()=>window.routeLenisProbe.instances.length===1&&!!window.__lenis);await frames(4)
     await p.evaluate(()=>{window.__lenis={marker:'synthetic replacement owner'}})
     await leave();await frames(5);const x=await snapshot()
     assert.equal(x.instances.length,1);assert.equal(x.instances[0].destroy,1);assert(!x.rootLenis)
     const retained=await p.evaluate(()=>window.__lenis?.marker==='synthetic replacement owner')
     assert.equal(retained,after)
     const pre=x.instances[0].frames['/auth/login']||0;await frames(5);assert.equal((await snapshot()).instances[0].frames['/auth/login']||0,pre)
     console.log('PASS optional synthetic debug-handle owner',mode,'retained=',retained,'real owned instance disposed=',x.instances[0].destroy)
   }else if(kind==='normal'){
     await p.waitForFunction(()=>window.routeLenisProbe.instances.length===1&&!!window.__lenis)
     await frames(5)
     let x=await snapshot();assert(x.global&&x.rootLenis&&(x.instances[0].frames['/']||0)>=3)
     await leave();await frames(5);x=await snapshot()
     console.log('OBSERVE',kind,JSON.stringify(x));assert(!x.global&&!x.rootLenis)
     assert.equal(x.instances.length,1);assert.equal(x.instances[0].destroy,1)
     const old=x.instances[0].frames['/auth/login']||0;await frames(5);assert.equal((await snapshot()).instances[0].frames['/auth/login']||0,old)
   }else{
     await frames(6);assert.equal((await snapshot()).instances.length,0)
     await leave();await frames(5);const x=await snapshot()
     console.log('OBSERVE',kind,JSON.stringify(x));assert(!x.global&&!x.rootLenis&&x.instances.length===0)
   }
   assert.deepEqual(denied,[],'all third-party resources locally stubbed');assert.deepEqual(errors,[],'no unexpected JS errors');console.log('PASS',mode,kind)
 }catch(error){console.error('Fixture context',kind,p.url(),{motion:[...motionUrls],errors,denied});throw error}finally{release.release();await ctx.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const kind of ['other-debug-owner'])await run(b,kind)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
