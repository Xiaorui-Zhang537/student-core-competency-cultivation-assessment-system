// Compiled teacher page. Local fixtures only; reject every external request and every non-GET.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after';
assert(['before','after'].includes(mode));
const origin = 'http://127.0.0.1:39857';
const rows = [
  {id:7,lessonId:23,title:'Previous binding',assignmentType:'course_bound'},
  {id:8,lesson_id:'23',title:'Current binding',assignmentType:'course_bound'},
  {id:9,title:'Non-course option',assignmentType:'regular'}
];
const response = data => ({json:{code:200,data}});
async function wait(fn,msg){
  const deadline=Date.now()+10000;
  while (!await fn()) {assert(Date.now()<deadline,msg);await new Promise(r=>setTimeout(r,20))}
}
async function test(b,scenario) {
  const p = await b.newPage({serviceWorkers:'block',reducedMotion:'reduce'}), main=p.locator('main');
  const section = n => main.locator('[draggable=true]').filter({hasText:'Lesson '+n});
  const button = (root,name) => root.getByRole('button',{name,exact:true});
  const a1=section(1), a2=section(2), logs=[], held=[], errors=[], denied=[];
  const alert=main.getByRole('alert').filter({hasText:'Assignment bindings could not be loaded.'});
  let lessonRead=0;
  async function release(what){
    const route=held.shift(), responseReady=p.waitForResponse(r=>r.request()===route.request());
    await route.fulfill(what);await(await responseReady).finished();
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  }
  try {
    p.setDefaultTimeout(9000);
    await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){} close(){}}});
    await p.routeWebSocket('**/*',s=>s.close());
    p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',r=>{
      const u=new URL(r.request().url()), k=u.pathname;
      if(u.origin!==origin || r.request().method()!=='GET'){denied.push(r.request().method()+' '+k);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      const ok=data=>r.fulfill(response(data));
      if(k==='/api/users/profile')return ok({id:19,role:'TEACHER',username:'Fixture'});
      if(k==='/api/courses/701')return ok({id:701,teacherId:19,title:'Example course'});
      if(k==='/api/files/related'){const what={course_material:'M',course_video:'V'}[u.searchParams.get('purpose')];assert(what);logs.push(what);return ok([{id:what==='M'?42:43,originalName:what==='M'?'Notes.pdf':'Clip.mp4'}])}
      if(k==='/api/lessons/course/701'){logs.push('L');lessonRead++;return ok(scenario==='no-lessons'?[]:[{id:23,title:'Lesson 1',courseId:701},{id:24,title:'Lesson 2',courseId:701}])}
      if(/^\/api\/lessons\/(23|24)\/materials$/.test(k)){logs.push('F'+k.split('/')[3]);return ok([{id:42}])}
      if(k==='/api/assignments'){assert.deepEqual(Object.fromEntries(u.searchParams),{page:'1',size:'100',courseId:'701'});logs.push('A');held.push(r);return}
      if(k==='/api/chapters/course/701'){logs.push('C');return ok([{id:31,title:'Independent chapter',orderIndex:1}])}
      return ok(k.endsWith('unread-count')?0:[]);
    });
    await p.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'});
    await wait(()=>held.length===1,'initial assignment GET');
    if(scenario!=='no-lessons'){
      if(after){assert.equal(await button(a1,'Unbound').count(),0);assert.equal(await button(a2,'Unbound').count(),0)}
      else await button(a1,'Unbound').waitFor();
    }
    const failure=['503','business','malformed','no-lessons','reload-during-retry'].includes(scenario);
    if(scenario==='leave'){
      await main.locator('nav span.cursor-pointer').click();await p.waitForURL(origin+'/teacher/courses');
      await release(response({items:rows}));assert(!logs.includes('C'),'no old course chapter read after departure');
    }else if(failure){
      await release(scenario==='malformed'?response(null):scenario==='business'?{json:{code:1001,data:null,message:'Fixture failure'}}:{status:503,json:{message:'Fixture unavailable'}});
      if(after){
        await alert.waitFor();await main.getByText('Independent chapter',{exact:true}).waitFor();
        if(scenario!=='no-lessons'){
          await a1.getByText('Binding unavailable',{exact:true}).waitFor();
          assert.equal(await button(a1,'Unbound').count(),0);
          await button(a1,'Notes.pdf').waitFor();
          assert(!await button(a1,'Pick').isDisabled());
        }
        assert.equal(await button(main,'Retry').count(),1);
        await button(alert,'Retry').click();await wait(()=>held.length===1,'assignment-only retry');
        if(scenario==='reload-during-retry'){await button(main,'Reload').press('Enter');await wait(()=>lessonRead===2,'replacement rows');await button(a1,'Notes.pdf').waitFor()}
        await release(response({items:rows,total:rows.length}));
        if(scenario!=='no-lessons'){await button(a1,'Current binding').waitFor();await button(a2,'Unbound').waitFor()}
        assert.equal(await alert.count(),0);
      }else{
        if(scenario!=='no-lessons')await button(a1,'Unbound').waitFor();
        assert.equal(await button(main,'Retry').count(),0);
        assert.equal(logs.includes('C'),scenario==='malformed','old rejected GET skips chapters, null masquerades as empty');
      }
    }else{
      const payload=scenario==='empty'?{items:[],total:0}:scenario==='wrapped'?{data:{items:rows}}:scenario==='raw'?rows:{items:rows,total:rows.length};
      await release(response(payload));await main.getByText('Independent chapter',{exact:true}).waitFor();
      await button(a1,scenario==='empty'?'Unbound':'Current binding').waitFor();await button(a2,'Unbound').waitFor();
      if(scenario==='normal'){await button(a1,'Current binding').click();await p.getByText('Previous binding',{exact:true}).waitFor();assert.equal(await p.getByText('Non-course option',{exact:true}).count(),0)}
    }
    const head=scenario==='no-lessons'?['M','V','L','A']:['M','V','L','F23','F24','A'];
    const extra=(scenario==='leave'||(!after&&failure&&scenario!=='malformed'))?[]:['C'];
    if(after && failure){extra.push('A');if(scenario==='reload-during-retry')extra.push('L','F23','F24')}
    assert.deepEqual(logs,[...head,...extra]);assert.deepEqual(denied,[]);
    if(after||!failure||scenario==='malformed')assert.deepEqual(errors,[]);
    console.log('PASS assignment read',mode,scenario,logs.join('→'));
  }finally{await p.close()}
}
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
  for(const s of (process.argv.includes('--smoke')?['503','empty']:['503','business','malformed','normal','empty','wrapped','raw','no-lessons','reload-during-retry','leave']))await test(b,s)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
