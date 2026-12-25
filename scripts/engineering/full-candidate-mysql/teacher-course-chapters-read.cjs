// Isolated, compiled teacher entry. No network or real writes; two cases simulate a successful chapter creation.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after';
assert(['before', 'after'].includes(mode));
const origin = 'http://127.0.0.1:39871';
const response = data => ({ json: { code: 200, data } });
const unavailable = { status: 503, json: { message: 'Fixture unavailable' } };
const chapters = [{ id: 32, title: 'Second chapter', orderIndex: 1 }, { id: 31, title: 'Bound chapter', orderIndex: 2 }];
async function waitFor(test, message) {
  const end = Date.now() + 12000;
  while (!await test()) { assert(Date.now() < end, message); await new Promise(r => setTimeout(r, 20)); }
}
async function run(browser, kind) {
  const p = await browser.newPage({ serviceWorkers:'block', reducedMotion:'reduce' });
  const main = p.locator('main'), rows = main.locator('div[draggable=true]');
  const first = rows.filter({ hasText:'First lesson' }), second = rows.filter({ hasText:'Second lesson' });
  const button = (where, name) => where.getByRole('button', { name, exact:true });
  const alert = main.getByRole('alert').filter({ hasText:'Chapters could not be loaded.' });
  const empty = main.getByText('No chapters', { exact:true });
  const logs = [], held = [], denied = [], errors = [];
  const waitRead = n => waitFor(() => held.length === n, 'Chapter GET #' + n);
  async function send(index, reply) {
    const r = held[index], done = p.waitForResponse(x => x.request() === r.request());
    await r.fulfill(reply); await (await done).finished();
    await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  }
  async function ready() {
    await button(first, 'Bound chapter').waitFor(); await button(second, 'Unset').waitFor();
    assert.deepEqual(await main.locator('li[draggable=true] > .min-w-0 > .font-medium').allTextContents(), ['Second chapter','Bound chapter']);
    assert.equal(await alert.count(),0); assert.equal(await empty.count(),0);
  }
  try {
    p.setDefaultTimeout(12000);
    await p.addInitScript(() => { localStorage.setItem('token','fixture'); localStorage.setItem('locale','en-US'); window.EventSource=class{addEventListener(){}close(){}}; });
    await p.routeWebSocket('**/*', s => s.close());
    p.on('pageerror', e => errors.push(e.message));
    await p.route('**/*', r => {
      const req=r.request(), u=new URL(req.url()), k=u.pathname;
      const ok = data => r.fulfill(response(data));
      if (u.origin===origin && ['overlap','retained'].includes(kind) && k==='/api/chapters' && req.method()==='POST') {
        assert.deepEqual(req.postDataJSON(), {courseId:701,title:'One synthetic chapter',description:''});
        logs.push('P'); return ok({id:35});
      }
      if (u.origin!==origin || req.method()!=='GET') { denied.push(req.method()+' '+k); return r.abort(); }
      if (!k.startsWith('/api/')) { const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html'); assert(f.startsWith(dist+path.sep)); return r.fulfill({path:f}); }
      if (k==='/api/users/profile') return ok({id:19,role:'TEACHER',username:'Fixture'});
      if (k==='/api/courses/701') return ok({id:701,teacherId:19,title:'Example course'});
      if (k==='/api/files/related') {logs.push(u.searchParams.get('purpose')==='course_material'?'M':'V'); return ok([]);}
      if (k==='/api/lessons/course/701') {logs.push('L'); return ok([{id:23,title:'First lesson',chapterId:31},{id:24,title:'Second lesson'}]);}
      if (/^\/api\/lessons\/(23|24)\/materials$/.test(k)) {logs.push('F'+k.split('/')[3]); return ok([]);}
      if (k==='/api/assignments') {logs.push('A'); return ok({items:[{id:8,lessonId:23,assignmentType:'course_bound',title:'Bound homework'}]});}
      if (k==='/api/chapters/course/701') {logs.push('C'); held.push(r); return;}
      return ok(k.endsWith('unread-count')?0:[]);
    });
    await p.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'}); await waitRead(1);
    await button(first,'Bound homework').waitFor();
    const expected=['M','V','L','F23','F24','A','C'];
    if(after) {
      assert.equal(await empty.count(),0); await first.getByText('#31',{exact:true}).waitFor();
      assert.equal(await button(second,'Unset').count(),0);
    } else { await empty.waitFor(); await button(second,'Unset').waitFor(); }
    if(kind==='leave') {
      await main.locator('nav span.cursor-pointer').click(); await p.waitForURL(origin+'/teacher/courses');
      await send(0,response(chapters)); assert.equal(await button(first,'Bound chapter').count(),0);
    } else if(kind==='retained') {
      await send(0,response(chapters)); await ready();
      const title=main.getByPlaceholder('e.g., Chapter 1 Basics'); await title.fill('One synthetic chapter');
      await button(main,'Add Chapter').click(); await waitRead(2); assert.equal(await title.inputValue(),'');
      await send(1,unavailable); expected.push('P','C');
      if(after){
        await alert.waitFor(); assert.equal(await empty.count(),0);
        assert.deepEqual(await main.locator('li[draggable=false] > .min-w-0 > .font-medium').allTextContents(),['Second chapter','Bound chapter']);
        assert(await button(main,'Delete Chapter').first().isDisabled());
        await first.getByText('#31',{exact:true}).waitFor(); assert.equal(await button(second,'Unset').count(),0);
        await button(alert,'Retry').click(); await waitRead(3); expected.push('C');
        await send(2,response([...chapters,{id:35,title:'One synthetic chapter',orderIndex:3}]));
        await button(first,'Bound chapter').waitFor(); await main.getByText('One synthetic chapter',{exact:true}).waitFor();
        assert(!await button(main,'Delete Chapter').first().isDisabled()); assert.equal(await alert.count(),0);
      }else{await ready();assert.equal(await button(main,'Retry').count(),0);}
    } else if(kind==='overlap') {
      const title=main.getByPlaceholder('e.g., Chapter 1 Basics'); await title.fill('One synthetic chapter');
      await button(main,'Add Chapter').click(); await waitRead(2);
      await send(1,response(chapters)); await ready(); assert.equal(await title.inputValue(),'');
      await send(0,response([])); if(after)await ready(); else await empty.waitFor();
      expected.push('P','C');
    } else if (['normal','wrapped','empty'].includes(kind)) {
      await send(0,response(kind==='empty'?[]:kind==='wrapped'?{data:chapters}:chapters));
      if(kind==='empty') { await empty.waitFor(); await button(second,'Unset').waitFor(); }
      else await ready();
    } else {
      await send(0,kind==='null'?response(null):kind==='business'?{json:{code:40001,data:null,message:'Fixture rejected'}}:unavailable);
      if(after) {
        await alert.waitFor(); assert.equal(await empty.count(),0); assert.equal(await button(second,'Unset').count(),0);
        await first.getByText('#31',{exact:true}).waitFor(); await button(alert,'Retry').click(); await waitRead(2); expected.push('C');
        if(kind==='repeat'){await send(1,unavailable);await alert.waitFor();await button(alert,'Retry').click();await waitRead(3);expected.push('C');}
        if(kind==='reload'){await button(main,'Reload').press('Enter');await waitFor(()=>logs.filter(k=>k==='F24').length===2,'replacement lesson rows');expected.push('L','F23','F24');}
        await send(held.length-1,response(chapters)); await ready();
      } else {
        await empty.waitFor();
        // Lesson 23 has chapterId 31, yet its own chapter selector offers only Unset.
        await first.locator('label').filter({hasText:/^Chapter$/}).locator('..').getByRole('button').click();
        const options=p.locator('.ui-popover-menu').getByRole('button');
        await options.filter({hasText:/^Unset$/}).waitFor(); assert.deepEqual(await options.allTextContents(),['Unset']);
        assert.equal(await button(main,'Retry').count(),0);
      }
    }
    assert.deepEqual(logs,expected); assert.deepEqual(denied,[]);
    if(after || !['503','business','repeat','reload'].includes(kind))assert.deepEqual(errors,[]);
    console.log('PASS chapter list',mode,kind,logs.join('→'));
  } finally {await p.close();}
}
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE});try{
  for(const kind of (process.argv.includes('--retained')?['retained']:process.argv.includes('--smoke')?['503','overlap']:['503','null','business','repeat','reload','normal','wrapped','empty','overlap','retained','leave']))await run(b,kind);
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
