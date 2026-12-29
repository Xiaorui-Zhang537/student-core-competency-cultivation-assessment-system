// node teacher-lesson-refresh-order.cjs DIST before|after [--smoke]; synthetic, read-only.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after';
assert(['before','after'].includes(mode));
const origin = 'http://127.0.0.1:39244', list='/api/lessons/course/701';
const course = {id:701,title:'Fixture seminar',teacherId:19};
const row = (id,title)=>({id,title,courseId:701,weight:1});
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
 let video,chapters=0;
 const lists=[],materials=[],assignments=[],errors=[],writes=[],external=[];
 try{
  p.setDefaultTimeout(45000);
  await p.addInitScript(()=>{localStorage.setItem('token','synthetic');localStorage.setItem('locale','en-US');
   window.EventSource=class{addEventListener(){} close(){}};
   const open=XMLHttpRequest.prototype.open;window.__lessonDone=0;
   XMLHttpRequest.prototype.open=function(method,url,...args){
    if(String(url).split('?')[0].endsWith('/lessons/course/701'))this.addEventListener('loadend',()=>++window.__lessonDone,{once:true});
    return open.call(this,method,url,...args);
   };
  });
  await p.routeWebSocket('**/*',w=>w.close()); p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname;
   if(req.method()!=='GET'){writes.push(req.method()+' '+k);return r.abort()}
   if(u.origin!==origin){external.push(u.origin);return r.abort()}
   if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');
    return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()
   }
   const ok=data=>r.fulfill({json:{code:200,data}});
   if(k==='/api/files/related'&&u.searchParams.get('purpose')==='course_video'&&scenario.startsWith('early')){video=r;return}
   if(k==='/api/chapters/course/701'){chapters++;return ok([])}
   if(k===list){lists.push(r);return}
   if(k==='/api/users/profile')return ok({id:19,username:'Fixture',role:'TEACHER'});
   if(k==='/api/courses/701')return ok(course);
   if(k==='/api/assignments'){assignments.push(Object.fromEntries(u.searchParams));return ok({items:[{id:900,lessonId:'23',assignmentType:'course_bound',title:'Selected binding'}],total:1})}
   const m=k.match(/^\/api\/lessons\/(\d+)\/materials$/); if(m){materials.push(Number(m[1]));return ok([])}
   return ok(/unread.*count/i.test(k)?0:[]);
  });
  const main=p.locator('main'), reload=main.getByRole('button',{name:'Reload',exact:true});
  const labels=()=>main.locator('[draggable="true"]').evaluateAll(nodes=>nodes.map(n=>n.innerText.split('\n').find(s=>/^(Seed|Old|Current|Return)/.test(s))||'?'));
  async function wait(test,msg){const end=Date.now()+120000;while(!await test()){assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,15))}}
  const count=n=>wait(()=>lists.length===n,'held list reads: '+n);
  async function send(index,items,status=200){const n=await p.evaluate(()=>window.__lessonDone);
   await lists[index].fulfill({status,json:status===200?{code:200,data:items}:{code:status,message:'Fixture unavailable'}});
   await p.waitForFunction(n=>window.__lessonDone>n,n);
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  }
  const checkLabels=async expected=>{await wait(async()=>JSON.stringify(await labels())===JSON.stringify(expected),'labels expected: '+expected)};
  await p.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'});if(scenario.startsWith('early')){
   await wait(()=>video,'video GET missing');await reload.press('Enter');await count(1);
   if(scenario==='early-pending-success'){
    await video.fulfill({json:{code:200,data:[]}});
    if(!after){
      await count(2);await send(0,[row(23,'Current explicit')]);await checkLabels(['Current explicit']);
      await send(1,[row(11,'Old initial')]);await checkLabels(['Old initial']);assert.deepEqual(materials,[23,11]);
    }else{
      await wait(()=>chapters===1,'mount must finish while early read is pending');assert.equal(lists.length,1);
      await send(0,[row(23,'Current explicit')]);await checkLabels(['Current explicit']);
      await main.getByRole('button',{name:'Selected binding',exact:true}).waitFor();assert.deepEqual(materials,[23]);assert.equal(lists.length,1);
    }
   }else if(scenario==='early-pending-failure'){
    await video.fulfill({json:{code:200,data:[]}});
    if(!after){
      await count(2);await send(1,[row(23,'Current recovery')]);await checkLabels(['Current recovery']);
      await send(0,null,503);await checkLabels(['Current recovery']);
    } else {
      // List metadata is ready, the initial read has not issued while the explicit read is still pending.
      await wait(()=>chapters===1,'mount must finish while early read is pending');
      assert.equal(lists.length,1);await send(0,null,503);await count(2);await send(1,[row(23,'Current recovery')]);await checkLabels(['Current recovery']);
    }
    await main.getByRole('button',{name:'Selected binding',exact:true}).waitFor();
    assert.equal(lists.length,2);assert.deepEqual(materials,[23]);
   }else if(scenario==='early-failure'){
    await send(0,null,503);await video.fulfill({json:{code:200,data:[]}});await count(2);
    await send(1,[row(23,'Current recovery')]);await checkLabels(['Current recovery']);
    await main.getByRole('button',{name:'Selected binding',exact:true}).waitFor();assert.deepEqual(materials,[23]);
   }else{
   await send(0,[row(23,'Current explicit')]);
   await checkLabels(['Current explicit']);await video.fulfill({json:{code:200,data:[]}});
   if(!after){await count(2);await send(1,[row(11,'Old initial')])}
   await wait(()=>chapters===1,'chapters missing');await checkLabels(after?['Current explicit']:['Old initial']);
   if(after)await main.getByRole('button',{name:'Selected binding',exact:true}).waitFor();
   assert.equal(lists.length,after?1:2);assert.deepEqual(materials,after?[23]:[23,11]);
   }
  }else if(scenario==='mount'||scenario==='mount-failure'){
   await count(1);
   await reload.press('Enter');await count(2);await send(1,[row(23,'Current A'),row(24,'Current B')]);await checkLabels(['Current A','Current B']);
   if(scenario==='mount-failure'){
    await send(0,null,503);
    if(after)await main.getByRole('button',{name:'Selected binding',exact:true}).waitFor();
    else await main.getByRole('button',{name:'Unbound',exact:true}).first().waitFor();
    assert.deepEqual(materials.slice().sort((a,b)=>a-b),[23,24]);
   }else{
   await send(0,[row(11,'Old mount')]);await checkLabels(after?['Current A','Current B']:['Old mount']);
   // Initial assignment and chapter reads must still finish after the obsolete mount list.
   await wait(()=>assignments.length===1,'initial binding read missing');
   if(after)await main.getByRole('button',{name:'Selected binding',exact:true}).waitFor();
   assert.deepEqual(materials.slice().sort((a,b)=>a-b),after?[23,24]:[11,23,24]);
   }
  }else{
   await count(1);await send(0,[row(10,'Seed')]);await checkLabels(['Seed']);await wait(()=>assignments.length===1,'initial binding read missing');
   await reload.press('Enter');await count(2);await reload.press('Enter');await count(3);
   if(scenario==='pending'){
    await send(1,[row(11,'Old reload')]);await checkLabels(after?['Seed']:['Old reload']);
    await send(2,[row(23,'Current')]);await checkLabels(['Current']);
    await main.getByRole('button',{name:'Selected binding',exact:true}).waitFor();
   }else{
    await send(2,[]);await checkLabels([]);await send(1,[row(11,'Old reload')]);await checkLabels(after?[]:['Old reload']);
    await reload.press('Enter');await count(4);await send(3,[row(23,'Returning lesson')]);await checkLabels(['Returning lesson']);
    await main.getByRole('button',{name:'Selected binding',exact:true}).waitFor();
   }
   assert.deepEqual(materials,after?[10,23]:[10,11,23]);
  }
  const abortedMount=scenario==='mount-failure'&&!after;
  if(!abortedMount)await wait(()=>chapters===1,'chapter list must load once');else assert.equal(chapters,0);
  assert.deepEqual(assignments,abortedMount?[]:[{courseId:'701',page:'1',size:'100'}]);
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log('PASS',mode,scenario,JSON.stringify({lists:lists.length,materials,assignmentReads:assignments.length,writes,errors}));
 }finally{await p.close()}
}
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 for(const s of process.argv.includes('--smoke')?['early','empty']:['early','early-failure','early-pending-failure','early-pending-success','mount','mount-failure','pending','empty'])await run(b,s)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
