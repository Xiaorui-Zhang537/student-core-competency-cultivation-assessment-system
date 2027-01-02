// Compiled public home. Only local fixtures; measurements count GL submissions within native RAF windows, not energy or latency.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode,report]=process.argv.slice(2),after=mode==='after',dist=path.resolve(bundle),origin='http://127.0.0.1:39148'
assert(['before','after'].includes(mode)&&report)

const selector='#overview .cursor-grab > canvas'
async function open(browser,width,height,kind='desktop'){
 const ctx=await browser.newContext({viewport:{width,height},isMobile:kind==='mobile',hasTouch:kind==='mobile',deviceScaleFactor:1,colorScheme:'light',reducedMotion:'reduce',serviceWorkers:'block'})
 const p=await ctx.newPage(), denied=[],errors=[];p.setDefaultTimeout(20000)
 p.on('pageerror',e=>errors.push(e.message))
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
  return r.fulfill({path:f})
 })
 await p.addInitScript(kind=>{
  localStorage.setItem('locale','en-US');localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none')
  const stats=new Map(),observed=[],labels=[]
  function get(c){
   if(!stats.has(c)) stats.set(c,{draw:0,clear:0,speed:0,uploads:[],sample:false,pixel:null})
   return stats.get(c)
  }
  window.heroProbe={stats,observed,labels,get}
  const f=CanvasRenderingContext2D.prototype.fillText
  CanvasRenderingContext2D.prototype.fillText=function(t,...rest){labels.push(String(t));return f.call(this,t,...rest)}
  for (const C of [window.WebGLRenderingContext,window.WebGL2RenderingContext].filter(Boolean)){
   const proto=C.prototype, names=new WeakMap()
   for(const method of ['drawArrays','drawElements','clear','texImage2D','uniform1f','getUniformLocation']){
    const original=proto[method]
    proto[method]=function(...args){
     const v=original.apply(this,args),c=this.canvas
     if(!c.parentElement?.classList.contains('cursor-grab'))return v
     const st=get(c)
     if(method==='clear')st.clear++
     if(method.startsWith('draw')){
      st.draw++
      if(st.sample && st.uploads.length && !st.pixel){
       const pixel=new Uint8Array(4)
       // Sample the frame inside the GL draw, before the browser discards its backing buffer.
       for(const x of [.5,.35,.65]){this.readPixels(Math.floor(this.drawingBufferWidth*x),Math.floor(this.drawingBufferHeight*.5),1,1,this.RGBA,this.UNSIGNED_BYTE,pixel);if(pixel[3]&&Math.max(...pixel.slice(0,3))>4){st.pixel=[...pixel];break}}
      }
     }
     if(method==='getUniformLocation'&&v)names.set(v,args[1])
     if(method==='uniform1f'&&names.get(args[0])==='uSpeed')st.speed=Math.max(st.speed,Math.abs(args[1]))
     if(method==='texImage2D'&&args.at(-1) instanceof HTMLImageElement){const k=new URL(args.at(-1).src).pathname;if(!st.uploads.includes(k))st.uploads.push(k)}
     return v
    }
   }
  }
  if(kind==='noIO')window.IntersectionObserver=undefined
  else{
   const IO=window.IntersectionObserver
   window.IntersectionObserver=class extends IO{
    constructor(cb,opts){super(cb,opts);this.cb=cb}
    observe(el){if(el.classList.contains('cursor-grab')&&el.querySelector('canvas')){this.el=el;this.canvas=el.querySelector('canvas');observed.push(this)}super.observe(el)}
    disconnect(){this.disconnected=true;super.disconnect()}
   }
  }
 },kind)
 await p.goto(origin+'/',{waitUntil:'domcontentloaded',timeout:80000})
 await p.locator(selector).waitFor({state:'attached',timeout:60000})
 return {ctx,p,async stop(){await ctx.close();assert.deepEqual(errors,[]);assert.deepEqual(denied,[])}}
}
async function frames(p,n){await p.evaluate(n=>new Promise(resolve=>{function tick(){if(--n===0)resolve();else requestAnimationFrame(tick)}requestAnimationFrame(tick)}),n)}
async function windowCounts(p,tag='current'){
 return p.evaluate(async({tag,sel})=>{
  const target=tag==='current'?document.querySelector(sel):window.heroProbe[tag],st=window.heroProbe.get(target)
  const frame=()=>new Promise(r=>requestAnimationFrame(r));await frame();const start=[st.clear,st.draw];for(let i=0;i<12;i++)await frame()
  const r=target.getBoundingClientRect();return {clears:st.clear-start[0],draws:st.draw-start[1],top:Math.round(r.top),bottom:Math.round(r.bottom),w:target.width,h:target.height}
 },{tag,sel:selector})
}
async function move(p,show){
 await p.evaluate(({show,sel})=>{
  const el=document.querySelector(sel),r=el.getBoundingClientRect()
  const y=show?Math.max(0,scrollY+r.top-(document.documentElement.clientHeight-r.height)*.5):scrollY+r.bottom+document.documentElement.clientHeight*2
  window.scrollTo({top:y,behavior:'instant'})
 },{show,sel:selector})
 await p.waitForFunction(({show,sel})=>{const r=document.querySelector(sel).getBoundingClientRect();return show?r.top<document.documentElement.clientHeight&&r.bottom>0:r.bottom<0},{show,sel:selector})
 await frames(p,4)
}
async function picture(p){
 await p.locator(selector).evaluate(c=>window.heroProbe.get(c).sample=true)
 await p.waitForFunction(sel=>!!window.heroProbe.get(document.querySelector(sel)).pixel,selector)
 return p.locator(selector).evaluate(c=>({...window.heroProbe.get(c),labels:[...new Set(window.heroProbe.labels)].filter(Boolean)}))
}
function running(x,label){assert.equal(x.clears,12,label+' single render per display frame: '+JSON.stringify(x));assert(x.draws>=12,label)}
function sleeping(x,label,kind){if(after&&kind!=='noIO'){assert.equal(x.draws,0,label);assert.equal(x.clears,0,label)}else running(x,label)}
async function driveBrowser(browser,kind){
 const mobile=kind==='mobile',width=mobile?390:1440,height=mobile?780:900
 const s=await open(browser,width,height,kind),{p}=s
 try{
  await move(p,true);const init=await picture(p),shown=await windowCounts(p);running(shown,'initial')
  for(const label of ['Login','Analytics','Student Management','AI Reports','AI Assistant','Learning Community'])assert(init.labels.includes(label),label)
  console.log(mode,kind,'visible',JSON.stringify(shown))
  const out={shown,initialPixel:init.pixel,initialUploads:init.uploads.sort()}
  const hit=await p.locator(selector).boundingBox(),v=await p.evaluate(()=>({cw:document.documentElement.clientWidth,ch:document.documentElement.clientHeight}))
  const x=Math.max(15,Math.min(v.cw-20,hit.x+hit.width*.73)),y=Math.max(15,Math.min(v.ch-20,hit.y+hit.height*.5)),end=Math.max(hit.x+10,x-Math.min(200,hit.width*.45))
  if(mobile){
   const cdp=await p.context().newCDPSession(p)
   for(const [type,px] of [['touchStart',x],['touchMove',end],['touchEnd',0]])await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:px,y}]})
   await cdp.detach()
  }else{
   await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(end,y,{steps:6});await p.mouse.up()
  }
  await p.waitForFunction(sel=>window.heroProbe.get(document.querySelector(sel)).speed>0.001,selector)
  await move(p,false);out.off=await windowCounts(p);sleeping(out.off,'offscreen',kind);assert(out.off.bottom<0);console.log(mode,kind,'offscreen',JSON.stringify(out.off))
  if(kind!=='noIO'){
   await p.setViewportSize({width:width-36,height:height-24});await frames(p,5)
   out.resizedOff=await windowCounts(p);sleeping(out.resizedOff,'resized offscreen',kind)
   assert(out.off.w!==out.resizedOff.w||out.off.h!==out.resizedOff.h,'GPU backing resized')
  }
  await move(p,true);out.back=await windowCounts(p);running(out.back,'returned')
  if(kind==='desktop'){
   if(after){
    // Exercise duplicate/batched delivery in addition to actual viewport crossings.
    await p.evaluate(sel=>{
     const c=document.querySelector(sel),o=window.heroProbe.observed.findLast(x=>x.canvas===c)
     const entry=isIntersecting=>({target:o.el,isIntersecting})
     o.cb([entry(false),entry(true)],o);o.cb([entry(true)],o)
    },selector)
    out.batchedVisible=await windowCounts(p);running(out.batchedVisible,'duplicate visible notification')
   }
   await move(p,false);await move(p,true);await move(p,false)
   await p.evaluate(sel=>window.heroProbe.old=document.querySelector(sel),selector)
   // Navbar stays fixed; toggle theme while the canvas is entirely above the viewport.
   await p.locator('nav button[title="Toggle Theme"]').click()
   await p.waitForFunction(sel=>document.documentElement.classList.contains('dark')&&window.heroProbe.old!==document.querySelector(sel),selector)
   await frames(p,6);out.newDarkOff=await windowCounts(p);assert(out.newDarkOff.bottom<0);sleeping(out.newDarkOff,'new dark instance offscreen',kind)
   await move(p,true);out.dark=await picture(p);assert(out.dark.uploads.some(k=>/^\/home\/gallery\/(?:[7-9]|1[0-2])\.jpg$/.test(k)))
   await p.locator('nav button[title="Language"]').click();await p.getByRole('button',{name:/^中文（简体）/}).click()
   await p.waitForFunction(()=>localStorage.getItem('locale')==='zh-CN')
   await frames(p,4);const z=await picture(p);for(const label of ['行为证据','数据分析','行为洞察','AI报告','AI助理','学习社区'])assert(z.labels.includes(label),label)
   out.dark={uploads:out.dark.uploads.sort(),pixel:out.dark.pixel};out.localeLabels=z.labels.filter(label=>!init.labels.includes(label))
   await p.evaluate(sel=>window.heroProbe.last=document.querySelector(sel),selector)
   await p.locator('.heroCtaBtn').first().click();await p.waitForURL('**/auth/login');await p.waitForFunction(sel=>!document.querySelector(sel),selector)
   const obs=await p.evaluate(()=>{const a=window.heroProbe.observed;for(const o of a)o.cb([{target:o.el,isIntersecting:true}],o);return a.map(o=>o.disconnected===true)})
   if(after)assert(obs.length>=3&&obs.every(Boolean),'disconnect on replacement and leave')
   for(const tag of ['old','last']){const c=await windowCounts(p,tag);assert.equal(c.draws,0);assert.equal(c.clears,0)}
   out.disconnected=obs.length
   await p.goBack();await p.locator(selector).waitFor({state:'attached'});await move(p,true);out.reentered=await windowCounts(p);running(out.reentered,'SPA reentry');await picture(p)
  }
  console.log(JSON.stringify({mode,kind,...out}));return out
 }finally{await s.stop()}
}
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
 try{
  const data={}
  for(const kind of ['desktop','mobile','noIO'])data[kind]=await driveBrowser(browser,kind)
  if(after){
   const baseline=JSON.parse(fs.readFileSync(report));for(const kind of Object.keys(data)){
    const prev=baseline[kind],cur=data[kind];assert.equal(cur.shown.w,prev.shown.w);assert.equal(cur.shown.h,prev.shown.h)
    assert.equal(cur.shown.draws,prev.shown.draws);assert.equal(cur.back.clears,prev.back.clears)
    assert.equal(cur.off.draws===0,kind!=='noIO');assert(prev.off.draws>0)
   }
   assert.deepEqual(data.desktop.localeLabels,baseline.desktop.localeLabels)
  }else fs.writeFileSync(report,JSON.stringify(data))
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
