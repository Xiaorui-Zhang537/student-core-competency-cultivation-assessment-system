// Compiled guest native-timing supplement; scheduling and timestamps are never replaced.
// Usage: node paired.cjs <frontend/dist> <before|after>, optional identical-trajectories oracle via BASELINE_RESULT.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const dist=path.resolve(process.argv[2]),mode=process.argv[3],before=mode==='before',origin='http://127.0.0.1:31922';
assert(['before','after'].includes(mode));
async function run(){
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--disable-dev-shm-usage']});
 try{
 const p=await b.newPage({viewport:{width:800,height:600},reducedMotion:'reduce',serviceWorkers:'block'});
 const errors=[],api=[],writes=[];p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url());
   if(req.method()!=='GET'){writes.push(u.pathname);return r.abort()}
   if(u.origin!==origin)return r.abort();
   if(u.pathname.startsWith('/api/')){api.push(u.pathname);return r.abort()}
   const f=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html');
   return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort();
 });
 await p.addInitScript(()=>{
   for(const [key,value] of Object.entries({locale:'en-US',backgroundLight:'none',backgroundDark:'none',cursorTrailMode:'off'}))localStorage.setItem(key,value);
   const owned=()=>/\/assets\/SmoothCursor-[^\s:/]+\.js:/.test(new Error().stack||'');
   const listeners=new Set(),callbacks=new Set(),pending=new Set();let frames=0,inputs=0;
   const add=window.addEventListener,remove=window.removeEventListener,raf=window.requestAnimationFrame.bind(window),cancel=window.cancelAnimationFrame.bind(window);
   add.call(window,'mousemove',()=>inputs++,{passive:true});
   window.addEventListener=function(t,f,...a){if(t==='mousemove'&&owned())listeners.add(f);return add.call(this,t,f,...a)};
   window.removeEventListener=function(t,f,...a){if(t==='mousemove')listeners.delete(f);return remove.call(this,t,f,...a)};
   window.requestAnimationFrame=fn=>{if(!callbacks.has(fn)&&!owned())return raf(fn);callbacks.add(fn);const id=raf(ts=>{pending.delete(id);frames++;fn(ts)});pending.add(id);return id};
   window.cancelAnimationFrame=id=>{pending.delete(id);return cancel(id)};
   window.smoothProbe={state:()=>({frames,inputs,pending:pending.size,listeners:listeners.size,active:document.documentElement.classList.contains('cursor-none'),transform:document.querySelector('.smooth-cursor-wrap')?.style.transform??null}),
   nativeFrames(n){return new Promise(resolve=>{function tick(){if(--n===0)resolve();else raf(tick)}raf(tick)})}};
 });
 await p.goto(origin+'/auth/forgot-password',{waitUntil:'domcontentloaded'});
 const choose=async name=>{const trigger=p.locator('button[title="Cursor Trail"]');await trigger.evaluate(el=>el.click());
   const btn=p.getByRole('button',{name:new RegExp('^'+name+'(?:\\s*✓)?$')});await btn.waitFor();await btn.evaluate(el=>el.click())};
 const state=()=>p.evaluate(()=>smoothProbe.state()),wait=n=>p.evaluate(n=>smoothProbe.nativeFrames(n),n);
 const position=s=>{const a=s?.match(/translate3d\(([-.\de+]+)px, ([-.\de+]+)px, 0px\) rotate\(([-.\de+]+)rad\)/i);return a&&a.slice(1).map(Number)};
 await choose('Smooth Cursor');await p.waitForFunction(()=>smoothProbe.state().transform?.includes('rotate(0rad)'));const neutral=await state();await wait(40);const idle=await state();assert.equal(idle.transform,neutral.transform);assert.equal(idle.listeners,1);assert.equal(idle.active,true);
 const neutralFrames=idle.frames-neutral.frames;assert(before?neutralFrames>=38:neutralFrames===0);
 await p.mouse.move(0,0);await p.mouse.move(0,0);await wait(6);const same=await state();assert(same.inputs>idle.inputs);assert.equal(same.transform,idle.transform);assert.equal(same.pending,before?1:0);if(!before)assert.equal(same.frames,idle.frames);
 const move=async(x,y)=>{
    await p.mouse.move(x,y);await p.waitForFunction(([x,y])=>{const txt=smoothProbe.state().transform||'',a=txt.match(/translate3d\(([-.\de+]+)px, ([-.\de+]+)px,/i);return a&&Math.abs(+a[1]-x)<.001&&Math.abs(+a[2]-y)<.001},[x,y],{timeout:12000});return state();
 };
 const first=await move(720,100);assert(first.frames>idle.frames);const firstPos=position(first.transform);assert(firstPos[2]>0&&firstPos[2]<Math.PI/2);
 const turned=await move(60,530);assert(turned.frames>first.frames);const turnPos=position(turned.transform);assert(turnPos[2]>Math.PI/2&&turnPos[2]<Math.PI);
 await choose('Off');await p.waitForFunction(()=>smoothProbe.state().transform===null);const off=await state();await p.mouse.move(400,300);await wait(24);const quiet=await state();assert.equal(off.frames,quiet.frames);assert.equal(quiet.pending,0);assert.equal(quiet.listeners,0);assert.equal(quiet.active,false);
 assert.deepEqual(api,[]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({mode,clock:'native unmodified browser rAF and document.timeline, real pointer',neutralFrames,neutral,idle,same,first,turned,quiet,api,writes,errors}));
 }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
