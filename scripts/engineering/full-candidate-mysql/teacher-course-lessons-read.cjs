// Compiled teacher course detail; all HTTP intercepted, synthetic GETs only.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after';
assert(['before','after'].includes(mode));
const origin = 'http://127.0.0.1:39869', response = data => ({json:{code:200,data}});
const failure = {status:503,json:{message:'Fixture unavailable'}};
const rows = [{id:23,courseId:701,title:'First lesson',chapterId:31},{id:24,courseId:701,title:'Second lesson'}];
async function wait(test,msg) {
  const end = Date.now()+12000;
  while (!await test()) {assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,20))}
}
async function run(browser, kind) {
  const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
  const main=p.locator('main'), section=main.locator('[draggable=true]').filter({hasText:'First lesson'});
  const button=(where,name)=>where.getByRole('button',{name,exact:true});
  const alert=main.getByRole('alert').filter({hasText:'Lessons could not be loaded.'});
  const empty=main.getByText('No lessons',{exact:true}), loading=main.getByRole('status').filter({hasText:'Loading...'});
  const logs=[],lists=[],files=[],denied=[],errors=[];
  const frame=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  async function send(r,answer) {
    const done=p.waitForResponse(x=>x.request()===r.request());
    await r.fulfill(answer);await (await done).finished();await frame();
  }
  try {
    p.setDefaultTimeout(12000);
    await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}});
    await p.routeWebSocket('**/*',s=>s.close());p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',r=>{
      const req=r.request(),u=new URL(req.url()), k=u.pathname;
      if(u.origin!==origin || req.method()!=='GET'){denied.push(req.method()+' '+k);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      const ok=data=>r.fulfill(response(data));
      if(k==='/api/users/profile')return ok({id:19,role:'TEACHER',username:'Fixture'});
      if(k==='/api/courses/701')return ok({id:701,teacherId:19,title:'Example course'});
      if(k==='/api/files/related'){const purpose=u.searchParams.get('purpose');assert(['course_material','course_video'].includes(purpose));logs.push(purpose==='course_material'?'M':'V');return ok(purpose==='course_material'?[{id:42,originalName:'Retained notes.pdf'}]:[])}
      if(k==='/api/lessons/course/701'){logs.push('L');lists.push(r);return}
      if(/^\/api\/lessons\/(23|24)\/materials$/.test(k)){logs.push('F'+k.split('/')[3]);if(kind==='retained' && files.length===0){files.push(r);return}return ok([{id:42}])}
      if(k==='/api/assignments'){logs.push('A');assert.deepEqual(Object.fromEntries(u.searchParams),{page:'1',size:'100',courseId:'701'});return ok({items:[{id:8,lessonId:23,assignmentType:'course_bound',title:'Bound homework'}]})}
      if(k==='/api/chapters/course/701'){logs.push('C');return ok([{id:31,title:'Chapter One',orderIndex:1}])}
      return ok(k.endsWith('unread-count')?0:[]);
    });
    const read=n=>wait(()=>lists.length===n,'lesson list request #'+n);
    const chapters=()=>wait(()=>logs.includes('C'),'independent chapters');
    await p.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'});await read(1);
    if(after){await loading.first().waitFor();assert.equal(await empty.count(),0)}
    else await empty.waitFor();
    let expected=['M','V','L'];
    if(kind==='normal'||kind==='wrapped'||kind==='empty'){
      await send(lists[0],response(kind==='normal'?rows:kind==='wrapped'?{data:rows}:[]));
      await chapters();
      if(kind==='empty')await empty.waitFor();
      else {await button(section,'Bound homework').waitFor();expected.push('F23','F24')}
      expected.push('A','C');assert.equal(await alert.count(),0);
    }else if(kind==='retained'){
      await send(lists[0],response(rows));await wait(()=>files.length===1&&logs.includes('F24'),'old row material pending');
      await button(main,'Reload').press('Enter');await read(2);await send(lists[1],failure);
      if(after)await alert.waitFor();
      await send(files[0],response([{id:42}]));await chapters();await button(section,'Retained notes.pdf').waitFor();await button(section,'Bound homework').waitFor();
      assert.equal(await empty.count(),0);expected.push('F23','F24','L','A','C');
      if(after){await button(alert,'Retry').click();await read(3);await send(lists[2],response([]));await empty.waitFor();assert.equal(await section.count(),0);expected.push('L')}
    }else if(kind==='leave'){
      await main.locator('nav span.cursor-pointer').click();await p.waitForURL(origin+'/teacher/courses');
      await send(lists[0],failure);assert.equal(await alert.count(),0);
    }else{
      const malformed=kind==='null', business=kind==='business';
      await send(lists[0],malformed?response(null):business?{json:{code:40001,message:'Fixture rejected'}}:failure);
      if(after){
        await alert.waitFor();await chapters();assert.equal(await empty.count(),0);
        assert.equal(await button(main,'Retry').count(),1);expected.push('A','C');
      }else{
        await empty.waitFor();assert.equal(await alert.count(),0);assert.equal(await button(main,'Retry').count(),0);
        if(malformed){await chapters();expected.push('A','C')}
      }
      // Ordinary Reload must recover too. Baseline has no section Retry.
      await (after && kind!=='reload'?button(alert,'Retry'):button(main,'Reload')).press('Enter');
      await read(2);expected.push('L');
      if(kind==='repeat'){
        await send(lists[1],failure);
        if(after){await alert.waitFor();await button(alert,'Retry').click()}else await button(main,'Reload').press('Enter');
        await read(3);expected.push('L');await send(lists[2],response([]));await empty.waitFor();
      }else{
        await send(lists[1],response(rows));await button(section,'Retained notes.pdf').waitFor();
        expected.push('F23','F24');
        if(after||malformed){await button(section,'Bound homework').waitFor();await button(section,'Chapter One').waitFor()}
        else {await section.getByText('Loading...',{exact:true}).waitFor();assert.equal(await button(section,'Bound homework').count(),0)}
      }
      assert.equal(await alert.count(),0);
    }
    assert.deepEqual(logs,expected);assert.deepEqual(denied,[]);
    if(after||['normal','wrapped','empty','leave','null'].includes(kind))assert.deepEqual(errors,[]);
    console.log('PASS lesson list',mode,kind,logs.join('→'));
  }finally{await p.close()}
}
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE});try{
  for(const s of (process.argv.includes('--smoke')?['503','retained']:['503','reload','null','business','repeat','normal','wrapped','empty','retained','leave']))await run(b,s);
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
