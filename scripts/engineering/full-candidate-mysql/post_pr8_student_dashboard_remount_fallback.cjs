// Production SPA with intercepted loopback routes and synthetic data only.
// NODE_PATH=... node student-dashboard-course-fallback-exit.cjs dist base|after|after-primary-retry|after-scoped
const assert=require('node:assert/strict'), fs=require('node:fs/promises'), path=require('node:path');
const {chromium}=require('playwright');
const dist=path.resolve(process.argv[2]), mode=process.argv[3], scoped=mode==='after-scoped', usesPrimaryRetry=scoped||mode==='after-primary-retry', after=mode==='after'||usesPrimaryRetry;
assert.ok(after||mode==='base');
const origin='http://127.0.0.1:4173';
const mime={'.css':'text/css','.js':'application/javascript','.html':'text/html','.svg':'image/svg+xml','.woff':'font/woff','.woff2':'font/woff2','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon'};
const login={id:'2002',username:'fixture student',nickname:'Fixture Student',role:'STUDENT'};
const agg='/api/students/dashboard', courses='/api/students/my-courses/paged';
const one=(title,id=7)=>({id,title,teacherName:'Fixture teacher',progress:42});
const snapshot=(title,progress=42,id)=>({stats:{overallProgress:progress}, recentCourses:title?[one(title)]:[],pendingAssignments:id?[{id,title:'Fixture assignment '+id,courseTitle:'Fixture course',dueDate:'2099-01-01T12:00:00Z'}]:[],recentGrades:[]});
const fail=(message)=>({status:503,message});
function gate() {let release;const promise=new Promise(r=>release=r);return {release,promise};}
const pageOf=(items)=>({items,total:items.length,page:1,totalPages:1});
async function main(){
 const exe=process.env.CHROMIUM_EXECUTABLE;const binary=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default;
 const browser=await chromium.launch({args:binary?.args,executablePath:exe||await binary.executablePath(),headless:true});
 let groups=0;
 try {
 async function run(name,primary,secondary,test){
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1420,height:960},timezoneId:'UTC'});
  const p=await context.newPage(), errors=[],writes=[];let ia=0,ib=0;
  try {
  p.setDefaultTimeout(12000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(()=>{
   localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');
   localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none');
   window.EventSource=class{addEventListener(){}close(){}};
   const open=XMLHttpRequest.prototype.open;window.__fixtureXHR=[];
   XMLHttpRequest.prototype.open=function(method,url,...rest){
    const u=new URL(url,location.href);const s={p:u.pathname,size:u.searchParams.get('size'),page:u.searchParams.get('page'),ended:false};
    window.__fixtureXHR.push(s);this.addEventListener('loadend',()=>{s.ended=true;},{once:true});
    return open.call(this,method,url,...rest);
   };
  });
  await p.routeWebSocket('**/*',s=>s.close());
  await p.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();
   if(!u.pathname.startsWith('/api/')){
    const file=path.resolve(dist,'.'+(path.extname(u.pathname)?u.pathname:'/index.html'));
    if(!file.startsWith(dist+path.sep))return route.abort();
    try{return await route.fulfill({body:await fs.readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}
    catch{return route.fulfill({status:404,body:''});}
   }
   if(req.method()!=='GET'){writes.push([req.method(),u.pathname]);return route.abort();}
   let data=[];
   if(u.pathname===agg)data=await primary[ia++];
   else if(u.pathname===courses&&u.searchParams.get('size')==='5')data=await secondary[ib++];
   else if(u.pathname===courses)data=pageOf([one('Fixture destination course',81)]);
   else if(u.pathname==='/api/users/profile')data=login;
   else if(/unread.*count/i.test(u.pathname))data=0;
   else if(u.pathname.endsWith('/submission'))data=null;
   else if(u.pathname.endsWith('/paged'))data=pageOf([]);
   if(data===undefined){errors.push('unscripted call '+u.pathname+u.search);return route.fulfill({status:500,json:{message:'unscripted fixture'}});}
   if(data?.status===503)return route.fulfill({status:503,json:{message:data.message}});
   return route.fulfill({json:{code:200,data,message:'ok'}});
  });
  const count=async(path,size=null)=>p.evaluate(([path,size])=>window.__fixtureXHR.filter(s=>s.p===path&&(!size||s.size===size)).length,[path,size]);
  const wait=async(path,n,size=null,ended=true)=>p.waitForFunction(([path,n,size,ended])=>window.__fixtureXHR.filter(s=>s.p===path&&(!size||s.size===size)&&(!ended||s.ended)).length>=n,[path,n,size,ended]);
  const waitUI=async(str)=>p.getByText(str,{exact:true}).first().waitFor();
  const settle=async()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const enter=async()=>{await p.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});await wait(agg,1,null,false);};
  const leave=async()=>{await p.getByRole('button',{name:/^(课程|我的课程|Courses|My Courses)$/i}).first().click();await p.waitForURL('**/student/courses');await waitUI('Fixture destination course');};
  const back=async()=>{await p.getByRole('button',{name:/^(工作台|仪表盘|Dashboard)$/i}).first().click();await p.waitForURL('**/student/dashboard');};
  await test({p,count,wait,waitUI,settle,enter,leave,back});
  const evidence=await p.evaluate(()=>window.__fixtureXHR.filter(x=>x.p.includes('dashboard')||x.p.endsWith('my-courses/paged')||x.p.endsWith('/submission')));
  for(const x of evidence.filter(x=>x.p===courses&&x.size==='5'))assert.equal(x.page,'1');
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);++groups;
  console.log(JSON.stringify({name,primary:ia,fallback:ib,destinationSize12:evidence.filter(x=>x.size==='12').length,submissionGets:evidence.filter(x=>x.p.endsWith('/submission')).length}));
  }finally{await context.close();}
 }
 const fallback=pageOf([one('Fixture supplemental course')]);
 {const a=gate();await run('exit before empty aggregate resolves',[a.promise],[fallback],async({enter,leave,wait,count,settle})=>{
  await enter();await leave();await wait(courses,1,'12');a.release(snapshot(''));await wait(agg,1);await settle();
  assert.equal(await count(courses,'5'),after?0:1);assert.equal(await count(courses,'12'),1);
 });}
 await run('active empty aggregate displays fallback',[snapshot('',64,501)],[fallback],async({enter,waitUI,wait,count})=>{
  await enter();await waitUI('Fixture supplemental course');await waitUI('64.00%');await wait('/api/assignments/501/submission',1);
  assert.equal(await count(courses,'5'),1);
 });
 await run('active nonempty aggregate uses no fallback',[snapshot('Fixture primary course',38,502)],[],async({enter,waitUI,wait,count})=>{
  await enter();await waitUI('Fixture primary course');await waitUI('38.00%');await wait('/api/assignments/502/submission',1);assert.equal(await count(courses,'5'),0);
 });
 await run('active fallback 503 keeps primary stats and notice',[snapshot('',59)],[fail('Fixture fallback failed')],async({enter,waitUI,count})=>{
  await enter();await waitUI('Fixture fallback failed');await waitUI('59.00%');assert.equal(await count(courses,'5'),1);
 });
 await run('active primary 503 and later successful remount',[fail('Fixture primary failed'),snapshot('Fixture recovered course')],[],async({enter,waitUI,count,leave,back,p})=>{
  await enter();await waitUI('Fixture primary failed');
  if(usesPrimaryRetry){await p.locator('main [role=alert]').getByRole('button',{name:'重试'}).waitFor();assert.equal(await p.getByText('0.00%',{exact:true}).count(),0);}
  else await waitUI('0.00%');
  await leave();await back();await waitUI('Fixture recovered course');assert.equal(await count(courses,'5'),0);
 });
 {const a=gate();await run('departed nonempty primary is not a confirmed scoped snapshot',[a.promise,fail('Fixture refresh failed')],[],async({enter,leave,back,waitUI,wait,count,settle,p})=>{
  await enter();await leave();a.release(snapshot('Fixture warm primary',49,503));await wait(agg,1);await settle();await back();await waitUI('Fixture refresh failed');if(scoped){await p.locator('main [role=alert] button').waitFor();assert.equal(await p.getByText('Fixture warm primary',{exact:true}).count(),0);assert.equal(await count('/api/assignments/503/submission'),0);}else{await waitUI('Fixture warm primary');await waitUI('49.00%');await wait('/api/assignments/503/submission',1);}assert.equal(await count(courses,'5'),0);
 });}
 {const b=gate();await run('departed fallback is not a confirmed scoped snapshot',[snapshot('',58,504),fail('Fixture refresh failed')],[b.promise],async({enter,leave,back,waitUI,wait,count,settle,p})=>{
  await enter();await wait(courses,1,'5',false);await leave();b.release(fallback);await wait(courses,1,'5');await settle();await back();await waitUI('Fixture refresh failed');if(scoped){await p.locator('main [role=alert] button').waitFor();assert.equal(await p.getByText('Fixture supplemental course',{exact:true}).count(),0);assert.equal(await count('/api/assignments/504/submission'),0);}else{await waitUI('Fixture supplemental course');await waitUI('58.00%');await wait('/api/assignments/504/submission',1);}assert.equal(await count(courses,'5'),1);
 });}
 {const a=gate();await run('remount before old aggregate finishes rejects stale by version',[a.promise,snapshot('Fixture current course',68)],[],async({enter,leave,back,waitUI,wait,count,settle})=>{
  await enter();await leave();await back();await waitUI('Fixture current course');a.release(snapshot('',20));await wait(agg,2);await settle();await waitUI('68.00%');assert.equal(await count(courses,'5'),0);
 });}
 {const a=gate();await run('skipped fallback retains last complete snapshot across failed refresh',[snapshot('Fixture cached course',83,507),a.promise,fail('Fixture final refresh failed')],[fallback],async({enter,leave,back,waitUI,wait,count,settle})=>{
  await enter();await waitUI('Fixture cached course');await wait('/api/assignments/507/submission',1);await leave();await back();await wait(agg,2,null,false);await leave();a.release(snapshot('',21,508));await wait(agg,2);await settle();if(!after)await wait(courses,1,'5');await back();
  await waitUI('Fixture final refresh failed');await waitUI(after?'Fixture cached course':'Fixture supplemental course');await waitUI(after?'83.00%':'21.00%');assert.equal(await count(courses,'5'),after?0:1);
 });}
 await run('active empty fallback retains primary snapshot',[snapshot('',43,509)],[pageOf([])],async({enter,waitUI,wait,count})=>{
  await enter();await waitUI('43.00%');await wait('/api/assignments/509/submission',1);assert.equal(await count(courses,'5'),1);
 });
 await run('active fallback still displays at most five courses',[snapshot('',33)],[pageOf(Array.from({length:7},(_,i)=>one('Fixture page row '+i,60+i)))],async({enter,waitUI,p,count})=>{
  await enter();await waitUI('33.00%');for(let i=0;i<5;i++)await waitUI('Fixture page row '+i);assert.equal(await p.getByText('Fixture page row 5',{exact:true}).count(),0);assert.equal(await count(courses,'5'),1);
 });
 {const b=gate();await run('remount supersedes previously issued fallback',[snapshot('',13),snapshot('Fixture current course',76)],[b.promise],async({enter,leave,back,waitUI,wait,count,settle,p})=>{
  await enter();await wait(courses,1,'5',false);await leave();await back();await waitUI('Fixture current course');b.release(fallback);await wait(courses,1,'5');await settle();await waitUI('76.00%');assert.equal(await p.getByText('Fixture supplemental course',{exact:true}).count(),0);assert.equal(await count(courses,'5'),1);
 });}
 {const a=gate();await run('departed primary 503 on destination',[a.promise],[],async({enter,leave,waitUI,wait,count,p,settle})=>{
  await enter();await leave();a.release(fail('Fixture departed primary failed'));await wait(agg,1);await settle();if(scoped)assert.equal(await p.getByText('Fixture departed primary failed',{exact:true}).count(),0);else await waitUI('Fixture departed primary failed');assert.equal(await count(courses,'5'),0);
 });}
 {const a=gate();await run('obsolete fallback 503 no longer shows on destination',[a.promise],[fail('Fixture obsolete supplemental request failed')],async({enter,leave,waitUI,wait,count,settle,p})=>{
  await enter();await leave();a.release(snapshot(''));await wait(agg,1);await settle();
  if(after)assert.equal(await p.getByText('Fixture obsolete supplemental request failed',{exact:true}).count(),0);else await waitUI('Fixture obsolete supplemental request failed');
  await waitUI('Fixture destination course');assert.equal(await count(courses,'5'),after?0:1);
 });}
 {const b=gate();await run('departed issued fallback 503 on destination',[snapshot('')],[b.promise],async({enter,leave,waitUI,wait,count,p,settle})=>{
  await enter();await wait(courses,1,'5',false);await leave();b.release(fail('Fixture issued fallback failed'));await wait(courses,1,'5');await settle();if(scoped)assert.equal(await p.getByText('Fixture issued fallback failed',{exact:true}).count(),0);else await waitUI('Fixture issued fallback failed');await waitUI('Fixture destination course');assert.equal(await count(courses,'5'),1);
 });}
 console.log(JSON.stringify({mode,groups,chromium:browser.version()}));
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
