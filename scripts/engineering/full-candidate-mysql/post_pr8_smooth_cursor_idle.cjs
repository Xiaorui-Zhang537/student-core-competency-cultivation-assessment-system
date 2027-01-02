// Compiled guest UI diagnostic. Only the optional SmoothCursor's frame queue, clock and style writes are observed.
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
   const queue=new Map(),callbacks=new Set(),listeners=new Set(),proxies=new WeakMap();
   let serial=0,clock=8192,frames=0,styles=0;
   const now=performance.now.bind(performance);
   Object.defineProperty(performance,'now',{value:()=>owned()?clock:now()});
   const timeline=document.timeline, timelineDesc=Object.getOwnPropertyDescriptor(AnimationTimeline.prototype,'currentTime');
   Object.defineProperty(timeline,'currentTime',{get(){return owned()?clock:timelineDesc.get.call(this)}});
   const nativeRAF=window.requestAnimationFrame.bind(window),nativeCancel=window.cancelAnimationFrame.bind(window);
   window.requestAnimationFrame=fn=>{
     if(callbacks.has(fn)||owned()){const id=--serial;queue.set(id,fn);callbacks.add(fn);return id;}
     return nativeRAF(fn);
   };
   window.cancelAnimationFrame=id=>queue.delete(id)||nativeCancel(id);
   const add=window.addEventListener,remove=window.removeEventListener;
   window.addEventListener=function(type,fn,...a){if(type==='mousemove'&&owned())listeners.add(fn);return add.call(this,type,fn,...a)};
   window.removeEventListener=function(type,fn,...a){if(type==='mousemove')listeners.delete(fn);return remove.call(this,type,fn,...a)};
   const style=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'style');
   Object.defineProperty(HTMLElement.prototype,'style',{...style,get(){
      const s=style.get.call(this);if(!this.classList.contains('smooth-cursor-wrap'))return s;
      if(!proxies.has(s))proxies.set(s,new Proxy(s,{get(t,k){const v=Reflect.get(t,k,t);return typeof v==='function'?v.bind(t):v},set(t,k,v){if(k==='transform')styles++;return Reflect.set(t,k,v,t)}}));
      return proxies.get(s);
   }});
   const state=()=>({frames,styles,pending:queue.size,listeners:listeners.size,active:document.documentElement.classList.contains('cursor-none'),
     transform:document.querySelector('.smooth-cursor-wrap')?.style.transform??null});
   window.smoothProbe={state,ticks(n,dt){const poses=[];for(let i=0;i<n;i++){
      clock+=Array.isArray(dt)?dt[i%dt.length]:dt;const batch=[...queue.values()];queue.clear();
      for(const fn of batch){frames++;fn(clock)}poses.push(state().transform);
   }return poses}};
 });
 await p.goto(origin+'/auth/forgot-password',{waitUntil:'domcontentloaded'});
 const choose=async name=>{const trigger=p.locator('button[title="Cursor Trail"]');await trigger.evaluate(el=>el.click());
   const btn=p.getByRole('button',{name:new RegExp('^'+name+'(?:\\s*✓)?$')});await btn.waitFor();await btn.evaluate(el=>el.click())};
 const state=()=>p.evaluate(()=>smoothProbe.state()),ticks=(n,dt)=>p.evaluate(([n,d])=>smoothProbe.ticks(n,d),[n,dt]);
 const poses={},samples={};
 const sha=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
 const block=async(name,n,dt)=>{const a=await state(),trace=await ticks(n,dt),z=await state();poses[name]=sha(trace);samples[name]={steps:n,frames:z.frames-a.frames,styles:z.styles-a.styles,pending:z.pending,first:trace[0],final:z.transform};return trace};
 const active=async()=>{await p.waitForFunction(()=>smoothProbe.state().listeners===1&&smoothProbe.state().transform!==null);assert((await state()).active)};
 const off=async()=>{await choose('Off');await p.waitForFunction(()=>smoothProbe.state().transform===null);const s=await state();assert.equal(s.listeners,0);assert.equal(s.pending,0);assert(!s.active)};
 const moved=(str,tx,ty)=>{const m=/translate3d\(([-.\de+]+)px, ([-.\de+]+)px, 0px\) rotate\(([-.\de+]+)rad\)/i.exec(str);assert(m,str);assert(Math.abs(+m[1]-tx)<0.001&&Math.abs(+m[2]-ty)<0.001,str);return +m[3]};
 await choose('Smooth Cursor');await active();
 const first=(await block('initial',1,16))[0];assert.equal(moved(first,0,0),0);
 const neutral=await block('neutral',90,[8,16,24,32]);assert(neutral.every(t=>t===first));
 assert.equal(samples.neutral.frames,before?90:0);assert.equal(samples.neutral.styles,before?90:0);
 await p.mouse.move(740,105);assert.equal((await state()).pending,1);
 const diagonal=await block('diagonal16',360,16);assert.notEqual(diagonal[0],first);const ang=moved(diagonal.at(-1),740,105);assert(Math.abs(ang)>0.05);
 const stayed=await block('stationary16',160,16);assert(stayed.every(t=>t===diagonal.at(-1)));
 assert.equal(samples.stationary16.styles,before?160:0);
 await p.mouse.move(18,545);await p.mouse.move(70,495);await p.mouse.move(30,555);assert.equal((await state()).pending,1);
 const turn=await block('turnVariable',70,[11,17,25,12,19]);assert.notEqual(turn[0],stayed[0]);assert.notEqual(turn[0],turn.at(-1));
 const settle=await block('settle32',360,32);const ang2=moved(settle.at(-1),30,555);assert.notEqual(ang2,ang);
 const idle32=await block('stationary32',180,[8,16,24,32]);assert(idle32.every(t=>t===settle.at(-1)));
 assert.equal(samples.stationary32.frames,before?180:0);assert.equal(samples.stationary32.styles,before?180:0);
 await p.mouse.move(540,320);await p.mouse.move(510,300);assert.equal((await state()).pending,1);
 const restart=await block('restartVariable',100,[25,13,16,32,10]);assert.notEqual(restart[0],settle.at(-1));moved(restart.at(-1),510,300);
 await off();await p.mouse.move(125,125);await block('off',40,16);assert.equal(samples.off.frames,0);assert.equal(samples.off.styles,0);
 await choose('Smooth Cursor');await active();
 const remount=await block('remount',64,16);assert(remount.every(t=>t===first));
 await p.mouse.move(400,160);assert.equal((await state()).pending,1);assert.notEqual((await block('reinput',2,16))[1],first);
 await off();await block('finalOff',20,32);assert.equal(samples.finalOff.frames,0);
 assert.deepEqual(api,[]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 const traceDigest=sha(poses),result={mode,traceDigest,poses,samples,api,writes,errors};
 assert.equal(traceDigest,'22ff1dd0ceded4533f17b2b1b4797a76a3441191bac14478d8f2fd5825b65aa0','baseline-frozen complete serialized CSS trajectory across real inputs');
 if(process.env.BASELINE_RESULT){const baseline=JSON.parse(fs.readFileSync(process.env.BASELINE_RESULT,'utf8'));assert.deepEqual(poses,baseline.poses,'all sampled CSS positions AND angles must match baseline exactly')}
 console.log(JSON.stringify(result));
 }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
