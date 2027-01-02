// Read-only TailedCursor lifecycle diagnostic, explicit live handles & deterministic input proof.
// Real compiled guest UI, real WebGL; strong refs intentionally preserve contexts only for measuring explicit cleanup.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const dist=path.resolve(process.argv[2]),mode=process.argv[3],before=mode==='before',noLoss=mode==='after-no-loss',origin='http://127.0.0.1:31922';
assert(['before','after','after-no-loss'].includes(mode));
async function main(){
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,
  args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
 try{
 const p=await b.newPage({viewport:{width:800,height:600},reducedMotion:'reduce',serviceWorkers:'block'});
 const errors=[],api=[],writes=[];
 p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(12000);
 await p.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url());
   if(req.method()!=='GET'){writes.push(u.pathname);return r.abort()}
   if(u.origin!==origin)return r.abort();
   if(u.pathname.startsWith('/api/')){api.push(u.pathname);return r.abort()}
   const f=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html');
   return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort();
 });
 await p.addInitScript(({noLoss})=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none');localStorage.setItem('cursorTrailMode','off');
   const owned=()=>/\/assets\/TailedCursor-[^\s:/]+\.js:/.test(new Error().stack||'');
   const contexts=new Map(),listeners=new Map(),pending=new Map(),callbacks=new Set();
   let serial=0;
   const nativeRandom=Math.random; Math.random=()=>owned()?0.5:nativeRandom();
   const get=HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext=function(type,...args){
     const gl=get.call(this,type,...args);
     if(gl&&/^webgl/.test(type)&&owned()&&!contexts.has(gl)){
       if(noLoss){
         const getExtension=gl.getExtension.bind(gl);
         gl.getExtension=name=>name==='WEBGL_lose_context'?null:getExtension(name);
       }
       contexts.set(gl,{type,canvas:this,draws:0,detachedDraws:0,uploads:0,geometryHead:null,
         counts:Object.create(null),resources:new Map(),frameUploads:0,positionHead:null,hasLossExtension:!!gl.getExtension('WEBGL_lose_context')});
     }
     return gl;
   };
   const methods=['drawElements','drawArrays','bufferSubData','createVertexArray','deleteVertexArray','createBuffer','deleteBuffer','createProgram','deleteProgram','createShader','deleteShader'];
   for(const cls of [WebGL2RenderingContext,WebGLRenderingContext]){
     for(const method of methods){
       const fn=cls.prototype[method];if(typeof fn!=='function')continue;
       cls.prototype[method]=function(...args){
         const c=contexts.get(this);
         const result=fn.apply(this,args);
         if(c){
           c.counts[method]=(c.counts[method]||0)+1;
           if(method==='drawElements'||method==='drawArrays'){
             c.draws++;c.frameUploads=0;if(!this.canvas.isConnected)c.detachedDraws++;
           }
           if(method==='bufferSubData'){
             c.uploads++;
             if(ArrayBuffer.isView(args[2])&&args[2].length>=3){
               c.geometryHead=[...args[2].subarray(0,9)];
               if(c.frameUploads++===0)c.positionHead=c.geometryHead;
             }
           }
           if(method.startsWith('create')&&result){
             const kind=method.slice(6); if(!c.resources.has(kind))c.resources.set(kind,[]); c.resources.get(kind).push(result);
           }
         }
         return result;
       };
     }
   }
   // Track exact component-owned listeners, leave browser's registration/invocation untouched.
   const add=window.addEventListener,remove=window.removeEventListener;
   window.addEventListener=function(type,fn,...args){
     if(owned()&&['resize','mousemove','touchstart','touchmove'].includes(type)){
       if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn);
     }
     return add.call(this,type,fn,...args);
   };
   window.removeEventListener=function(type,fn,...args){
     if(listeners.has(type))listeners.get(type).delete(fn);
     return remove.call(this,type,fn,...args);
   };
   const raf=window.requestAnimationFrame.bind(window),cancel=window.cancelAnimationFrame.bind(window);
   window.requestAnimationFrame=fn=>{
     if(owned()||callbacks.has(fn)){
       const id=--serial;pending.set(id,fn);callbacks.add(fn);return id;
     }
     return raf(fn);
   };
   window.cancelAnimationFrame=id=>pending.delete(id)||cancel(id);
   window.tailedProbe={
     state:()=>({pending:pending.size,listeners:Object.fromEntries([...listeners].map(([k,s])=>[k,s.size])),
       contexts:[...contexts].map(([gl,c])=>({type:c.type,connected:c.canvas.isConnected,width:c.canvas.width,height:c.canvas.height,
       lost:gl.isContextLost(),draws:c.draws,detachedDraws:c.detachedDraws,uploads:c.uploads,geometryHead:c.geometryHead,positionHead:c.positionHead,counts:c.counts,hasLossExtension:c.hasLossExtension,live:Object.fromEntries([...c.resources].map(([k,rs])=>[k,rs.filter(r=>gl['is'+k](r)).length]))}))}),
     step(){const batch=[...pending];pending.clear();for(const [,fn] of batch)fn(performance.now())}
   };
 },{noLoss});
 await p.goto(origin+'/auth/forgot-password',{waitUntil:'domcontentloaded'});
 const trigger=p.locator('button[title="Cursor Trail"]');
 const choose=async name=>{
   await trigger.evaluate(el=>el.click());
   const btn=p.getByRole('button',{name:new RegExp('^'+name+'(?:\\s*✓)?$')});
   await btn.waitFor();await btn.evaluate(el=>el.click());
 };
 const state=()=>p.evaluate(()=>tailedProbe.state());
 const ready=async(expected)=>{
   await p.waitForFunction(n=>tailedProbe.state().contexts.filter(c=>c.connected).length===n,expected);
 };
 const assertActive=(s,n)=>{
   assert.equal(s.pending,1);assert.equal(s.contexts.length,n);
   assert(s.contexts[n-1].connected);assert(!s.contexts[n-1].lost);assert(s.contexts[n-1].draws>0);
   assert.deepEqual(s.listeners,{resize:1,mousemove:1,touchstart:1,touchmove:1});
   assert(s.contexts[n-1].counts.createBuffer>0);assert(s.contexts[n-1].counts.createProgram>0);assert.equal(s.contexts[n-1].hasLossExtension,!noLoss);
 };
 const assertOff=(s,n)=>{
   assert.equal(s.pending,0);assert.equal(s.contexts.length,n);
   assert.deepEqual(s.listeners,{resize:0,mousemove:0,touchstart:0,touchmove:0});
   for(const c of s.contexts){
     assert(!c.connected);assert.equal(c.lost,!before&&!noLoss);assert.equal(c.detachedDraws,0);
     if(before){
       assert.equal(c.counts.deleteBuffer||0,0);assert.equal(c.counts.deleteProgram||0,0);assert.equal(c.counts.deleteVertexArray||0,0);assert.equal(c.counts.deleteShader||0,0);
       assert.deepEqual(c.live,{Buffer:6,Shader:2,Program:1,VertexArray:1});
     }else{
       assert.equal(c.counts.deleteBuffer,c.counts.createBuffer);assert.equal(c.counts.deleteProgram,c.counts.createProgram);assert.equal(c.counts.deleteShader,c.counts.createShader);
       assert(Object.values(c.live).every(n=>n===0));
       if(c.counts.createVertexArray)assert.equal(c.counts.deleteVertexArray,c.counts.createVertexArray);
     }
   }
 };
 await choose('Tailed Cursor');await ready(1);
 const initial=await state();assertActive(initial,1);assert(initial.contexts[0].positionHead.every(n=>n===0));
 await p.evaluate(()=>tailedProbe.step());const neutral=await state();assertActive(neutral,1);assert(neutral.contexts[0].positionHead.every(n=>n===0));
 // Real pointer input moves the polyline, and the next component-owned frame actually renders.
 await p.mouse.move(740,105);await p.evaluate(()=>tailedProbe.step());
 const move=await state();assertActive(move,1);
 assert(move.contexts[0].draws>neutral.contexts[0].draws);
 assert(move.contexts[0].uploads>neutral.contexts[0].uploads);
 assert(move.contexts[0].positionHead.some(n=>Math.abs(n)>1e-6));
 await p.setViewportSize({width:920,height:660});await p.waitForFunction(()=>tailedProbe.state().contexts[0].width>800);
 await p.evaluate(()=>tailedProbe.step());const resized=await state();assertActive(resized,1);
 assert(resized.contexts[0].draws>move.contexts[0].draws);
 await choose('Off');await ready(0);const off=await state();assertOff(off,1);
 await p.mouse.move(35,65);await p.evaluate(()=>tailedProbe.step());
 const quiet=await state();assertOff(quiet,1);assert.equal(quiet.contexts[0].draws,off.contexts[0].draws);
 await choose('Tailed Cursor');await ready(1);const remount=await state();assertActive(remount,2);
 assert.equal(remount.contexts[0].draws,off.contexts[0].draws);assert(remount.contexts[1].positionHead.every(n=>n===0));
 await p.mouse.move(460,520);await p.evaluate(()=>tailedProbe.step());
 const reinput=await state();assertActive(reinput,2);
 assert(reinput.contexts[1].draws>remount.contexts[1].draws);
 assert(reinput.contexts[1].positionHead.some(n=>Math.abs(n)>1e-6));
 await choose('Off');await ready(0);await p.mouse.move(130,130);await p.evaluate(()=>tailedProbe.step());
 const done=await state();assertOff(done,2);
 assert.deepEqual(done.contexts.map(c=>c.draws),reinput.contexts.map(c=>c.draws));
 assert.deepEqual(api,[]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({mode,initial,neutral,move,resized,off,quiet,remount,reinput,done,api,writes,errors}));
 } finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
