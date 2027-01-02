// The actual guest cursor menu and real WebGL draws, in a local synthetic SPA.
// Hold only the frame requested directly after the fluid canvas draws, to count
// independently scheduled simulation loops without timing or GPU-speed assertions.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],before=mode==='before',origin='http://127.0.0.1:31921'
assert(['before','after'].includes(mode))
async function main(){
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,
  args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']})
 try{
  const p=await b.newPage({viewport:{width:800,height:600},reducedMotion:'reduce',serviceWorkers:'block'})
  const errors=[],api=[],writes=[]
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(10000)
  await p.route('**/*',r=>{
   const u=new URL(r.request().url())
   if(r.request().method()!=='GET'){writes.push(u.pathname);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(u.pathname.startsWith('/api/')){api.push(u.pathname);return r.abort()}
   const f=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html')
   return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
  })
  await p.addInitScript(()=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('backgroundLight','none');localStorage.setItem('cursorTrailMode','off')
   const gls=new Set(),draws=new Map(),pending=new Map(),callbacks=new Set()
   let last=null,serial=0
   // A draw tags the immediately following frame; synthetic inputs clear it on return.
   for(const cls of [WebGL2RenderingContext,WebGLRenderingContext]){
    const draw=cls.prototype.drawElements
    cls.prototype.drawElements=function(...args){
     if(this.canvas.id==='fluid'){gls.add(this);draws.set(this,(draws.get(this)||0)+1);last=this}
     return draw.apply(this,args)
    }
   }
   const raf=window.requestAnimationFrame.bind(window),cancel=window.cancelAnimationFrame.bind(window)
   window.requestAnimationFrame=fn=>{
    if(last||callbacks.has(fn)){
     const id=--serial;pending.set(id,fn);callbacks.add(fn);last=null;return id
    }
    return raf(fn)
   }
   window.cancelAnimationFrame=id=>pending.delete(id)||cancel(id)
   window.probe={
    counts:()=>({pending:pending.size,draws:[...draws.values()],lost:[...gls].map(g=>g.isContextLost())}),
    step(){const batch=[...pending];pending.clear();for(const [,fn] of batch)fn(performance.now());last=null},
    mouse(type){document.body.dispatchEvent(new MouseEvent(type,{bubbles:true,clientX:45,clientY:65}));last=null},
    touch(){const a=[1,2].map(identifier=>new Touch({identifier,target:document.body,clientX:12+identifier,clientY:27}))
     document.body.dispatchEvent(new TouchEvent('touchstart',{targetTouches:a,touches:a,changedTouches:a,bubbles:true}));last=null}
   }
  })
  await p.goto(origin+'/auth/forgot-password',{waitUntil:'domcontentloaded'})
  const trigger=p.locator('button[title="Cursor Trail"]')
  const choose=async name=>{
   await trigger.evaluate(el=>el.click())
   const btn=p.getByRole('button',{name:new RegExp('^'+name+'(?:\\s*✓)?$')})
   await btn.waitFor();await btn.evaluate(el=>el.click())
  }
  const count=()=>p.evaluate(()=>probe.counts())
  await choose('Fluid Cursor');await p.locator('#fluid').waitFor()
  const initial=await count();assert.equal(initial.pending,1);assert(initial.draws[0]>0)
  await p.evaluate(()=>probe.mouse('mousemove'));const mouse=await count();assert.equal(mouse.pending,before?2:1)
  await p.evaluate(()=>probe.touch());const touch=await count();assert.equal(touch.pending,before?4:1)
  await p.evaluate(()=>probe.step());const tick=await count();assert.equal(tick.pending,touch.pending);assert(tick.draws[0]>touch.draws[0])
  // While active, a press still splats immediately rather than just scheduling work.
  await p.evaluate(()=>probe.mouse('mousedown'));assert((await count()).draws[0]>tick.draws[0])
  await choose('Off');await p.locator('#fluid').waitFor({state:'detached'})
  const off=await count();assert.equal(off.pending,before?4:0);assert.equal(off.lost[0],!before)
  await p.evaluate(()=>probe.mouse('mousedown'));const offPress=await count();assert.equal(offPress.draws[0]>off.draws[0],before)
  // Re-enter then leave without first input: this covers still-armed one-shot listeners.
  await choose('Fluid Cursor');await p.locator('#fluid').waitFor();const again=await count()
  assert.equal(again.pending,before?5:1);assert.equal(again.draws.length,2)
  await choose('Off');await p.locator('#fluid').waitFor({state:'detached'})
  await p.evaluate(()=>probe.mouse('mousemove'));const done=await count();assert.equal(done.pending,before?6:0)
  assert.deepEqual(done.lost,[!before,!before]);assert.deepEqual(api,[]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS fluid cursor real WebGL lifecycle '+mode,JSON.stringify({initial:initial.pending,mouse:mouse.pending,touch:touch.pending,off:off.pending,stalePress:offPress.draws[0]-off.draws[0],remountAndLeave:done.pending,contextsLost:done.lost,api,writes,errors}))
 }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
