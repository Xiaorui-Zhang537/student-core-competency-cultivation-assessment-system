// Compiled course page, synthetic owner and files. All network requests intercepted.
const assert = require('node:assert/strict'), path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after';
assert(['before','after'].includes(mode));
const origin = 'http://127.0.0.1:39841';
async function wait(fn, name) {
  const end = Date.now()+12000;
  while (!await fn()) { assert(Date.now()<end, name); await new Promise(r=>setTimeout(r,25)); }
}
async function run(browser, scenario) {
  const p = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
  const m = p.locator('main'), log=[], held={M:[],V:[]}, errors=[], unexpected=[];
  const lesson = m.locator('[draggable=true]').filter({hasText:'Synthetic lesson'});
  const slots = {M:{name:'Material.pdf',empty:'No materials',error:'Could not load course materials.'},
                 V:{name:'Video.mp4',empty:'No videos',error:'Could not load course videos.'}};
  const send = async (k,data,fail=false) => {
    const route = held[k].shift(), response = p.waitForResponse(r=>r.request()===route.request());
    await route.fulfill(fail?{status:503,json:{message:'Synthetic read failure'}}:{json:{code:200,data}});
    await (await response).finished();
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  };
  const data = k => [{id:k==='M'?42:43,originalName:slots[k].name}];
  const need = k => wait(()=>held[k].length>0, k+' request');
  const visible = text => m.getByText(text,{exact:true}).first().waitFor();
  const chooseVideo=lesson.getByRole('button',{name:'Pick',exact:true});
  try {
    await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}});
    p.setDefaultTimeout(10000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.routeWebSocket('**/*',s=>s.close());
    await p.route('**/*',r=>{
      const u=new URL(r.request().url()),k=u.pathname;
      if (scenario==='overlap' && u.origin===origin && k==='/api/files/upload' && r.request().method()==='POST') {
        log.push('mock upload');return r.fulfill({json:{code:200,data:{id:77}}});
      }
      if (u.origin!==origin || r.request().method()!=='GET') {unexpected.push(k);return r.abort()}
      if (!k.startsWith('/api/')) {const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      const ok=data=>r.fulfill({json:{code:200,data}});
      if(k==='/api/users/profile')return ok({id:19,role:'TEACHER',username:'Fixture'});
      if(k==='/api/courses/701')return ok({id:701,title:'Synthetic course',teacherId:19});
      if(k==='/api/files/related'){assert.equal(u.searchParams.get('relatedId'),'701');const what={course_material:'M',course_video:'V'}[u.searchParams.get('purpose')];assert(what);log.push(what);held[what].push(r);return}
      if(k==='/api/lessons/course/701'){log.push('L');return ok([{id:23,courseId:701,title:'Synthetic lesson'}])}
      if(k==='/api/lessons/23/materials'){log.push('F');return ok([{id:42,originalName:'Bound material'}])}
      if(k==='/api/assignments'){log.push('A');return ok({items:[{id:9,lessonId:23,title:'Bound assignment',assignmentType:'course_bound'}],total:1})}
      if(k==='/api/chapters/course/701'){log.push('C');return ok([])}
      return ok(k.endsWith('unread-count')?0:[]);
    });
    await p.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'});
    await need('M'); await need('V');
    if(after){assert.equal(await m.getByText(slots.M.empty,{exact:true}).count(),0);assert.equal(await m.getByText(slots.V.empty,{exact:true}).count(),0)}
    if(scenario==='overlap'){
      // Positive control: an ordinary mock upload requests newer library metadata while mount's GET is pending.
      await m.locator('input[type=file]').first().setInputFiles({name:'example.pdf',mimeType:'application/pdf',buffer:Buffer.from('synthetic')});
      await wait(()=>held.M.length===2,'upload-triggered reread');
      held.M.reverse();await send('M',data('M'));await visible(slots.M.name);
      await send('M',[{id:41,originalName:'Old.pdf'}]);await need('V');await send('V',[]);
      await wait(()=>log.includes('C'),'mounted');
      await visible(after?slots.M.name:'Old.pdf');
      assert.equal(await m.getByText(after?'Old.pdf':slots.M.name,{exact:true}).count(),0);
      assert.deepEqual(log.slice(0,2).sort(),['M','V']); assert.deepEqual(log.slice(2),['mock upload','M','L','F','A','C']);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
      console.log('PASS course libraries',mode,scenario,log.join('→'));return;
    }
    const failures = scenario==='both'?['M','V']:scenario==='materials'?['M']:scenario==='videos'?['V']:[];
    const leave = scenario.startsWith('leave')?(scenario==='leaveM'?'M':'V'):null;
    let oldFailure=false;
    for(const k of ['M','V']){
      await need(k);
      if(leave===k){await m.locator('nav span.cursor-pointer').click();await p.waitForURL(origin+'/teacher/courses');await send(k,[]);if(k==='M')await send('V',[]);await p.waitForTimeout(160);break}
      await send(k,scenario==='empty'?[]:data(k),failures.includes(k));
      if(!after && failures.includes(k)){
        await visible(slots[k].empty);
        assert.equal(await m.getByRole('button',{name:'Retry',exact:true}).count(),0);
        assert.deepEqual(log,k==='M'?['M']:['M','V']);oldFailure=true;break;
      }
    }
    if(leave){assert.deepEqual(log.slice().sort(),['M','V'])}
    else if(!oldFailure){
      await wait(()=>log.includes('C'),'other course sections still loaded');
      await lesson.getByRole('button',{name:'Bound assignment',exact:true}).waitFor();
      assert.deepEqual(log,['M','V','L','F','A','C']);
      if(failures.includes('M')){await visible('Bound material');assert.equal(await lesson.getByRole('button',{name:'Bound material',exact:true}).count(),0)}
      if(failures.includes('V'))assert(await chooseVideo.isDisabled());
      for(const k of ['M','V']){
        const {name,empty,error}=slots[k];
        if(failures.includes(k)){
          const alert=m.getByRole('alert').filter({hasText:error});
          await alert.waitFor();assert.equal(await m.getByText(empty,{exact:true}).count(),0);
          const retry=alert.getByRole('button',{name:'Retry',exact:true});
          await retry.click();await need(k);await send(k,data(k));
          await visible(name);assert.equal(await alert.count(),0);
        }else await visible(scenario==='empty'?empty:name);
      }
      assert.deepEqual(log,['M','V','L','F','A','C',...failures]);
      assert.equal(await chooseVideo.isDisabled(),false);
      if(scenario!=='empty')await lesson.getByRole('button',{name:'Material.pdf',exact:true}).waitFor();
    }
    if(!oldFailure)assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
    console.log('PASS course libraries',mode,scenario,log.join('→'));
  } finally {await p.close()}
}
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
  for(const x of (process.argv.includes('--smoke')?['materials','videos']:['materials','videos','both','empty','normal','leaveM','leaveV','overlap']))await run(b,x)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
