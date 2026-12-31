// Normal compiled SPA, independent contexts, loopback-only synthetic GETs. No shared-store injection.
// node student-dashboard-remount.cjs <dist> before|after [case...]
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const [dir,mode,...only]=process.argv.slice(2),fixed=mode==='after',dist=path.resolve(dir);
assert.ok(['before','after'].includes(mode));const origin='http://127.0.0.1:39914';
const agg='/api/students/dashboard',courses='/api/students/my-courses/paged',listing='/api/students/assignments';
const all=['remount-empty','overlap','shared-cache','semantics','check-error','cached-error','late-check','late-check-error','left-aggregate','late-aggregate-error','late-fallback-error','unrelated-owner'];
function gate(){let open;const wait=new Promise(resolve=>open=resolve);return {wait,open}}
const row=(id,title='Task '+id,dueDate='2099-01-01T12:00:00Z')=>({id,title,dueDate,courseTitle:'Course'});
const snapshot=(n,rows)=>({recentCourses:[{id:42,title:'Dashboard '+n}],pendingAssignments:rows,recentGrades:[],stats:{overallProgress:n,pendingAssignments:rows.length}});
const pageOf=items=>({items,page:1,size:12,total:items.length,totalPages:1});
const sub=(status='SUBMITTED',more={})=>({status,...more});
async function run(b,name){
 assert.ok(all.includes(name));const c=await b.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}}),p=await c.newPage();
 const errors=[],requests=[],byId={},blocks=[],reads=[];let d=0;
 const hold=()=>{const v=gate();blocks.push(v);return v};const gateD=hold(),gateS=hold();
 const signals=new Map(),started=k=>{if(!signals.has(k))signals.set(k,gate());return signals.get(k)};
 const signal=(k)=>started(k).open();
 const ids=['101','102','103','104','105'];
 const mixed=[row(1),row(2),row(3),row(3,'Duplicate graded row'),row(4),row(5),row(6),row(7),row(8),row(9),row(10,'Expired','2000-01-01T12:00:00Z')];
 const mixedSub={1:null,2:sub('graded'),3:sub('SUBMITTED'),4:sub('LATE'),5:sub('DRAFT',{content:'answer'}),6:sub('DRAFT',{fileIds:['4']}),7:sub('DRAFT',{submittedAt:'2026-01-01'}),8:sub('DRAFT',{content:'  ',fileIds:[]}),9:undefined,10:null};
 const failure={fixtureStatus:503};
 async function aggregate(n){
  if(name==='late-aggregate-error'||name==='late-fallback-error'){
    if(n===2){await gateD.wait;return snapshot(n,[])}
    if(name==='late-fallback-error')return {...snapshot(n,[]),recentCourses:[]};
    await gateS.wait;return failure;
  }
  if(name==='unrelated-owner'){await gateD.wait;return failure}
  if(name==='left-aggregate'&&n===1){await gateD.wait;return snapshot(n,[row(909)])}
  if(['remount-empty','overlap'].includes(name)&&n===2)await gateD.wait;
  if(name==='remount-empty')return snapshot(n,n===1?ids.map(id=>row(+id)):[]);
  if(name==='overlap')return snapshot(n,n===1?[row(101),row(102)]:[row(102),row(103)]);
  if(name==='semantics')return snapshot(n,mixed);
  if(name==='cached-error')return snapshot(n,[row(n===1?101:202)]);
  if(name==='late-check'||name==='late-check-error')return snapshot(n,[row(101)]);
  if(name==='check-error'||name==='shared-cache')return snapshot(n,[row(101)]);
  throw Error('unexpected aggregate '+n);
 }
 async function submission(id,n){
  if(name==='unrelated-owner')await gateS.wait;
  if(name==='semantics')return mixedSub[id];
  if(name==='shared-cache')return n===1?sub('GRADED',{content:'graded'}):undefined;
  if(name==='overlap'&&id==='102')return n===1?sub():undefined;
  if(name==='check-error'&&n===1)return failure;
  if(name==='cached-error'&&id==='202'&&n===1)return failure;
  if((name==='late-check'||name==='late-check-error')&&n===1){await gateS.wait;return name==='late-check-error'?failure:sub()}
  return undefined;
 }
 try{
  p.setDefaultTimeout(20000);
  await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('token','fixture-only');localStorage.setItem('locale','en-US');
    window.EventSource=class{addEventListener(){}close(){}};window.fixtureDone=[];window.fixtureOpened=[];
    const orig=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(method,url,...rest){
      window.fixtureOpened.push(new URL(url,location.href).pathname);
      this.addEventListener('loadend',()=>{const k=this.getResponseHeader('X-Fixture');if(k)window.fixtureDone.push(k)},{once:true});return orig.call(this,method,url,...rest);
    };
  },origin);
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close());
  await p.route('**/*',async r=>{
   const q=r.request(),u=new URL(q.url()),k=u.pathname;
   if(q.method()!=='GET'||u.origin!==origin){errors.push(q.method()+' '+u.origin+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   let value=[],key='';const m=k.match(/^\/api\/assignments\/(\d+)\/submission$/);
   if(k===agg){const n=++d;key='D'+n;requests.push(key);signal(key);value=await aggregate(n)}
   else if(m){const id=m[1],n=byId[id]=(byId[id]||0)+1;key='S'+id+':'+n;requests.push(key);signal(key);value=await submission(id,n)}
   else if(k===courses&&u.searchParams.get('size')==='5'&&name==='late-fallback-error'){
     key='F';requests.push(key);signal(key);await gateS.wait;value=failure;
   }else if(k===courses)value=pageOf([{id:88,title:'Destination course'}]);
   else if(k===listing)value=pageOf([row(101,'Assignment route fixture')]);
   else if(k==='/api/users/profile')value={id:88,role:'STUDENT',username:'Fixture'};
   else if(k.endsWith('/paged'))value=pageOf([]);else if(k.includes('count'))value=0;
   const status=value?.fixtureStatus||200,headers=key?{'X-Fixture':key}:{};
   return r.fulfill({status,headers,json:{code:status,...(value!==undefined&&status===200?{data:value}:{}),message:status===503?'Fixture status unavailable':'Success'}});
  });
  const done=k=>p.waitForFunction(k=>window.fixtureDone.includes(k),k),seen=k=>Promise.race([started(k).wait,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('missing wire request '+k)),19000);timer.unref()})]);
  const frame=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const go=async suffix=>{const target='/student/'+suffix;const label=suffix==='courses'?/^(Courses|My Courses|课程|我的课程)$/i:/^(Dashboard|工作台|仪表盘)$/i;
    await p.getByRole('button',{name:label}).first().click();await p.waitForURL('**'+target)};
  const leave=async()=>{await go('courses');await p.getByText('Destination course',{exact:true}).first().waitFor()};
  const title=s=>p.locator('main h4').getByText(s,{exact:true}),yes=s=>title(s).waitFor(),no=async s=>assert.equal(await title(s).count(),0,s);
  const alert=p.locator('main [role=alert]').filter({has:p.locator('button')}),loading=p.locator('main [role=status]').filter({hasText:'Loading dashboard'});
  const retry=async()=>{await alert.waitFor();await alert.getByRole('button').click()};
  const snap=n=>yes('Dashboard '+n),dash=()=>p.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});
  const empt=()=>p.getByText('No upcoming assignments.',{exact:true}).waitFor();
  if(name==='shared-cache'){
    await p.goto(origin+'/student/assignments',{waitUntil:'domcontentloaded'});await done('S101:1');await p.getByText('Assignment route fixture',{exact:true}).first().waitFor();
    const cached=()=>p.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('submission').submissions.get('101')?.status);
    assert.equal(await cached(),'GRADED');await go('dashboard');await done('S101:2');await snap(1);
    if(fixed)await yes('Task 101');else await empt();assert.equal(await cached(),'GRADED','other caller cache contract');
    assert.deepEqual(byId,{101:2});
  }else{
   await dash();
   if(name==='remount-empty'||name==='overlap'){
     await snap(1);const old=name==='remount-empty'?ids:['101','102'];await Promise.all(old.map(x=>done('S'+x+':1')));await yes('Task 101');
     await leave();await go('dashboard');await seen('D2');
     if(fixed){
       await loading.waitFor();await frame();assert.deepEqual(Object.values(byId),old.map(()=>1));
       const opened=await p.evaluate(()=>window.fixtureOpened.filter(x=>/\/assignments\/\d+\/submission$/.test(x)).length);assert.equal(opened,old.length);
       await no('Task 101');await no('Dashboard 1');
     }else{await Promise.all(old.map(x=>done('S'+x+':2')));await yes('Task 101')}
     reads.push({phase:'D2 held',submissionGets:{...byId},oldCard:await title('Task 101').count()});
     gateD.open();await done('D2');await snap(2);
     if(name==='remount-empty'){await empt();assert.equal(Object.values(byId).reduce((x,y)=>x+y,0),fixed?5:10)}
     else{await done('S103:1');await yes('Task 103');if(fixed){await yes('Task 102');assert.deepEqual(byId,{101:1,102:2,103:1})}else await no('Task 102')}
     await no('Task 101');
   }else if(name==='semantics'){
     await Promise.all(mixed.map(x=>done('S'+x.id+':1')));await snap(1);for(const id of [1,8,9])await yes('Task '+id);
     for(const id of [2,3,4,5,6,7])await no('Task '+id);await no('Expired');await no('Duplicate graded row');assert.deepEqual(Object.values(byId),Array(10).fill(1));
   }else if(name==='check-error'){
     await done('S101:1');if(fixed){await alert.waitFor();await no('Task 101');await no('Dashboard 1');assert.equal(await p.getByText('No upcoming assignments.',{exact:true}).count(),0);await retry();await done('S101:2');await snap(2);assert.equal(await alert.count(),0)}await yes('Task 101');
   }else if(name==='cached-error'){
     await done('S101:1');await snap(1);await yes('Task 101');await leave();await go('dashboard');await done('S202:1');
     if(fixed){await alert.waitFor();assert.match(await alert.innerText(),/last successful/);await snap(1);await yes('Task 101');await no('Task 202');await retry();await done('S202:2');await snap(3);await yes('Task 202');await no('Task 101')}else{await snap(2);await yes('Task 202')}
   }else if(name==='late-check'||name==='late-check-error'){
     await seen('S101:1');await leave();await go('dashboard');await done('S101:2');await snap(2);await yes('Task 101');gateS.open();await done('S101:1');await frame();
     if(fixed){await yes('Task 101');assert.equal(await alert.count(),0);assert.equal(await p.getByText('Fixture status unavailable',{exact:true}).count(),0)}
     else if(name==='late-check')await empt();else await p.getByText('Fixture status unavailable',{exact:true}).first().waitFor();
   }else if(name==='late-aggregate-error'||name==='late-fallback-error'){
     const oldKey=name==='late-aggregate-error'?'D1':'F';await seen(oldKey);await leave();await go('dashboard');await seen('D2');
     gateS.open();await done(oldKey);await frame();
     if(fixed){await loading.waitFor();await no('Dashboard 1');assert.equal(await p.getByText('Fixture status unavailable',{exact:true}).count(),0)}
     else await p.getByText('Fixture status unavailable',{exact:true}).first().waitFor();
     gateD.open();await done('D2');await snap(2);assert.equal(await alert.count(),0);assert.deepEqual(byId,{});
   }else if(name==='unrelated-owner'){
     await seen('D1');await p.getByRole('button',{name:/^(Assignments|My Assignments|作业|我的作业)$/i}).first().click();await p.waitForURL('**/student/assignments');await seen('S101:1');
     const uiLoading=()=>p.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('ui').loading);
     await frame();assert.equal(await uiLoading(),true,'held assignment-status GET owns global loading');
     gateD.open();await done('D1');await frame();assert.equal(await uiLoading(),fixed,'late dashboard aggregate must not clear other owner');
     gateS.open();await done('S101:1');await frame();assert.equal(await uiLoading(),false);await p.getByText('Assignment route fixture',{exact:true}).first().waitFor();
   }else if(name==='left-aggregate'){
     await seen('D1');await leave();gateD.open();await done('D1');await frame();assert.deepEqual(byId,{});await p.getByText('Destination course',{exact:true}).first().waitFor();
   }
  }
  assert.deepEqual(errors,[]);console.log(JSON.stringify({case:name,mode,requests,observations:reads,pageErrors:errors.length,nonGET:0}));
 }finally{blocks.forEach(g=>g.open());await c.close()}
}
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const n of only.length?only:all)await run(b,n)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
