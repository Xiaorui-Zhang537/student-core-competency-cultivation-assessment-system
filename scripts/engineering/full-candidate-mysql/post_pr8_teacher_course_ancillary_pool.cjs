// Compiled teacher course page. Synthetic GETs only. Peak counts application requests, not server latency.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after',smoke=process.argv.includes('--smoke');
assert(['before','after'].includes(mode));
const origin='http://127.0.0.1:39840',row=id=>({id,courseId:701,title:'Lesson '+id,weight:1});
const until=async(fn,msg)=>{let end=Date.now()+18000;while(!await fn()){assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,20))}};
async function test(browser,kind){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1360,height:900}});p.setDefaultTimeout(18000);
 const n=kind==='bulk'?(smoke?16:100):['refresh','leave'].includes(kind)?12:2;
 const orig=Array.from({length:n},(_,i)=>row(100+i)),ids=[],held=[],bad=[],errors=[];
 const main=p.locator('main'),rows=main.locator('[draggable=true]').filter({hasText:/Lesson \d+/});
 const reload=main.getByRole('button',{name:'Reload',exact:true});
 const selector=r=>r.getByRole('button',{name:'Pick material',exact:true});
 let listN=0,assignN=0,chapN=0,auto=false;
 try{
  await p.addInitScript(()=>{
   localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');
   window.EventSource=class{addEventListener(){}close(){}};
   const open=XMLHttpRequest.prototype.open,send=XMLHttpRequest.prototype.send;
   window.__mat={active:0,peak:0,started:[]};
   XMLHttpRequest.prototype.open=function(method,url,...rest){this.__material=String(url).match(/\/lessons\/(\d+)\/materials(?:\?|$)/)?.[1];return open.call(this,method,url,...rest)};
   XMLHttpRequest.prototype.send=function(...args){
    if(this.__material){const s=window.__mat;s.started.push(Number(this.__material));s.peak=Math.max(s.peak,++s.active);const done=()=>{if(this.readyState===4){--s.active;this.removeEventListener('readystatechange',done)}};this.addEventListener('readystatechange',done)}
    return send.apply(this,args)
   };
  });
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',s=>s.close());
  const answer=(r,id)=>r.fulfill({json:{code:200,data:id===100||id===300?[{id:42,originalName:'Lesson file'}]:[]}});
  await p.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname;
   if(u.origin!==origin||req.method()!=='GET'){bad.push(req.method()+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
   const ok=data=>r.fulfill({json:{code:200,data}});
   if(k==='/api/users/profile')return ok({id:19,role:'TEACHER',username:'Fixture'});
   if(k==='/api/courses/701')return ok({id:701,title:'Fixture seminar',teacherId:19});
   if(k==='/api/files/related')return ok(u.searchParams.get('purpose')==='course_material'?[{id:42,originalName:'Library file'}]:[]);
   if(k==='/api/lessons/course/701'){++listN;return ok(listN===1?orig:[row(300)])}
   if(k==='/api/assignments'){++assignN;return ok({items:[{id:12,lessonId:'100',assignmentType:'course_bound',title:'Bound assignment'}],total:1})}
   if(k==='/api/chapters/course/701'){++chapN;return ok([])}
   const m=k.match(/^\/api\/lessons\/(\d+)\/materials$/);
   if(m){const id=Number(m[1]);ids.push(id);if(auto)return answer(r,id);held.push({r,id});return}
   return ok(k.endsWith('unread-count')?0:[]);
  });
  await p.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'});
  await until(()=>held.length===(after?Math.min(4,n):n),'initial reads');
  const first=rows.first(), stats=()=>p.evaluate(()=>({...window.__mat}));
  const start=await stats();assert.equal(start.started.length,after?Math.min(4,n):n);
  assert.equal(await selector(first).count(),after?0:1);
  const drain=async()=>{auto=true;await Promise.all(held.splice(0).map(({r,id})=>answer(r,id)))};
  if(kind==='bulk'){
   await drain();await until(async()=>chapN===1&&(await stats()).active===0&&ids.length===n,'load completed and queue drained');assert.equal(assignN,1);
   const s=await stats();assert.equal(s.peak,after?4:n);assert.equal(s.active,0);
   assert.deepEqual([...ids].sort((a,b)=>a-b),orig.map(r=>r.id));assert.equal(await rows.count(),n);
   await first.getByRole('button',{name:'Library file',exact:true}).waitFor();await first.getByRole('button',{name:'Bound assignment',exact:true}).waitFor();
   assert.equal(await selector(rows.last()).count(),1);
  }else if(kind==='refresh'){
   await reload.click();await until(()=>listN===2,'fresh list');await rows.filter({hasText:'Lesson 300'}).waitFor();
   await drain();await until(()=>chapN===1&&ids.includes(300),'fresh bindings');await rows.first().getByRole('button',{name:'Library file',exact:true}).waitFor();
   assert.equal(assignN,1);assert.deepEqual(ids.filter(id=>id!==300).sort((a,b)=>a-b),orig.slice(0,after?4:n).map(r=>r.id));
   assert.equal((await stats()).peak,after?4:n+1);
  }else if(kind==='leave'){
   if(after) await until(()=>assignN===1&&chapN===1,'independent reads while active');
   await main.locator('nav span.cursor-pointer').click();await p.waitForURL(origin+'/teacher/courses');await drain();await until(async()=>(await stats()).active===0,'old reads settled');
   assert.equal(ids.length,after?4:n);assert.equal(chapN,after?1:0);assert.equal(assignN,after?1:0);
  }else{
   for(const {r,id} of held.splice(0)){if(id!==100)await answer(r,id);else if(kind==='invalid')await r.fulfill({json:{code:200,data:{}}});else await r.fulfill({status:503,json:{message:'fixture'}})}
   await until(()=>chapN===1,'finish after row failure');assert.equal(assignN,1);assert.equal(await selector(rows.last()).count(),1);
   if(after){
    await first.getByRole('alert').waitFor();assert.equal(await selector(first).count(),0);await first.getByRole('button',{name:'Retry',exact:true}).click();
    await until(()=>held.length===1,'retry only row');assert.equal(held[0].id,100);await drain();await first.getByRole('button',{name:'Library file',exact:true}).waitFor();
    assert.deepEqual(ids,[100,101,100]);
   }else{assert.equal(await selector(first).count(),1);assert.equal(await first.getByRole('button',{name:'Retry',exact:true}).count(),0)}
   assert.equal(listN,1);
  }
  assert.deepEqual(bad,[]);assert.deepEqual(errors,[]);console.log('PASS lesson material pool',mode,kind,'rows',n,'peak',(await stats()).peak,'GETs',ids.length);
 }finally{await p.close()}
}
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{for(const k of (smoke?['bulk','http']:['bulk','refresh','leave','http','invalid']))await test(b,k)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
