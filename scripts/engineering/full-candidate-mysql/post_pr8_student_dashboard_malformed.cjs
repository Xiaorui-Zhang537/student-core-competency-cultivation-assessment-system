// Paired compiled-route test: ordinary navigation, synthetic loopback reads only.
// node runner.cjs DIST before|after [case...]
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const dist=path.resolve(process.argv[2]),mode=process.argv[3],origin='http://127.0.0.1:39914';
// The shared chat store independently lists memberships at size=1000 on shell startup.
// Retain it in the raw log, exclude only that unrelated read from dashboard-path assertions.
const agg='/api/students/dashboard',courses='/api/students/my-courses/paged';
const snapshot={stats:{overallProgress:72,activeCourses:1,pendingAssignments:1,averageScore:4,totalStudyTime:0,weeklyStudyTime:0,unreadNotifications:0},recentCourses:[{id:88,title:'Last complete course'}],pendingAssignments:[{id:77,title:'Last complete assignment',courseTitle:'Fixture',dueDate:'2099-01-01T12:00:00Z'}],recentNotifications:[],recentGrades:[]};

const fixed=mode==='after';assert.ok(fixed||mode==='before');
const valid={stats:{overallProgress:73},recentCourses:[{id:'88',title:'Fresh course'}],pendingAssignments:[],recentGrades:null};
const inputs={
  omitted:{}, 'envelope-no-data':undefined, nonarray:{...snapshot,pendingAssignments:{}},
  'stats-only-empty':{stats:{}},'stats-array':{...snapshot,stats:[]}, 'root-array':[], 'course-null-row':{...snapshot,recentCourses:[null]},
  'assignment-missing-id':{...snapshot,pendingAssignments:[{title:'Missing ID'}]},
  'grade-wrong-shape':{...snapshot,recentGrades:'bad'},'bad-score':{...snapshot,stats:{averageScore:'not a number'}},
  'valid-empty':valid,'empty-stats-valid-lists':{stats:{},recentCourses:[{id:88,title:'Fresh course'}],pendingAssignments:[]}, 'sparse-null':{stats:{overallProgress:'73'},recentCourses:[{id:88,title:'Fresh course'}],pendingAssignments:null},
  'bad-fallback':{...valid,recentCourses:[]},
};
const cases=fixed?[...Object.keys(inputs),'initial-invalid','late-invalid']:['omitted','envelope-no-data','nonarray','valid-empty','sparse-null','initial-invalid','late-invalid','bad-fallback'];
async function run(b,name){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}});
 const issues=[],consoleIssues=[],bad=[],requests=[];let hit=0,release,started;const held=new Promise(r=>release=r),seen=new Promise(r=>started=r);
 try{
 p.setDefaultTimeout(15000);
 await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('token','fixture-only');localStorage.setItem('locale','en-US');
   localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none');window.EventSource=class{addEventListener(){}close(){}};window.fixtureDone=[];
   const orig=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(method,url,...rest){this.addEventListener('loadend',()=>{const k=this.getResponseHeader('X-Fixture');if(k)window.fixtureDone.push(k)},{once:true});return orig.call(this,method,url,...rest)};
 },origin);
 p.on('pageerror',e=>issues.push(e.message));p.on('console',msg=>{if(msg.type()==='error'||msg.type()==='warning')consoleIssues.push(msg.text())});await p.routeWebSocket('**/*',ws=>ws.close());
 await p.route('**/*',async r=>{
 const q=r.request(),u=new URL(q.url()),k=u.pathname;
 if(q.method()!=='GET'||u.origin!==origin){bad.push(q.method()+' '+u.origin+k);return r.abort()}
 if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
 let data=[],key='';
 if(k===agg){
   const n=++hit;requests.push('D'+n);key='D'+n;
   if(name==='late-invalid'&&n===1){started();await held;data={...snapshot,pendingAssignments:{}}}
   else if(name==='initial-invalid')data=n===1?{}:valid;
   else if(name==='late-invalid')data=valid;
   else data=n===1?snapshot:n===2?inputs[name]:valid;
 }else if(k===courses){
   const size=u.searchParams.get('size');requests.push('C'+size);key='C'+size;
   data=name==='bad-fallback'&&size==='5'?{items:{bad:true}}:
     {items:size==='5'?[]:[{id:99,title:'Destination course'}],total:size==='5'?0:1,page:1,size:Number(size),totalPages:1};
 }else if(/^\/api\/assignments\/[^/]+\/submission$/.test(k)){requests.push(k);data=undefined}
 else if(k==='/api/users/profile')data={id:99,role:'STUDENT',username:'Fixture'};
 else if(k.endsWith('/paged'))data={items:[],total:0};else if(k.includes('count'))data=0;
 return r.fulfill({headers:key?{'X-Fixture':key}:{},json:{code:200,message:'Success',...(data===undefined?{}:{data})}});
 });
 const done=key=>p.waitForFunction(key=>window.fixtureDone.includes(key),key),yes=text=>p.getByText(text,{exact:true}).first().waitFor();

 const alert=p.locator('main [role=alert]').filter({has:p.locator('button')});
 const empty=p.getByText('No upcoming assignments.',{exact:true}),percent=n=>yes(n+'.00%');
 const frames=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
 const leave=async()=>{await p.getByRole('button',{name:/^(Courses|My Courses)$/}).first().click();await p.waitForURL('**/student/courses');await yes('Destination course')};
 const back=async()=>{await p.getByRole('button',{name:'Dashboard',exact:true}).first().click();await done('D2')};
 const state=()=>p.evaluate(()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('student');
   return {accepted:s.hasDashboardSnapshot,failed:s.dashboardReadFailed,progress:s.dashboardData.overallProgress}});
 const retry=async n=>{await alert.getByRole('button').click();await done('D'+n);await percent(73);await empty.waitFor();assert.equal(await alert.count(),0);assert.deepEqual(await state(),{accepted:true,failed:false,progress:73})};
 await p.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});
 if(name==='late-invalid'){
   await seen;await leave();await back();await percent(73);release();await done('D1');await frames();await percent(73);assert.equal(await alert.count(),0);
   assert.deepEqual(requests.filter(k=>k!=='C1000'),['D1','C12','D2']);
 }else if(name==='initial-invalid'){
   await done('D1');
   if(fixed){await alert.waitFor();assert.deepEqual(await state(),{accepted:false,failed:true,progress:0});assert.equal(await p.locator('main div.text-4xl').count(),0);assert.equal(await empty.count(),0);assert.deepEqual(requests.filter(k=>k!=='C1000'),['D1']);await retry(2)}
   else{await done('C5');await percent(0);await empty.waitFor();assert.equal(await alert.count(),0)}
 }else{
   await done('D1');await percent(72);await yes('Last complete assignment');await leave();await back();
   const prefix=['D1','/api/assignments/77/submission','C12','D2'];
   if(['valid-empty','sparse-null','empty-stats-valid-lists'].includes(name)||(fixed&&name==='bad-fallback')){
     await percent(name==='empty-stats-valid-lists'?0:73);await empty.waitFor();assert.equal(await alert.count(),0);assert.deepEqual(requests.filter(k=>k!=='C1000'),name==='bad-fallback'?[...prefix,'C5']:prefix)
   }else if(fixed){
     await alert.waitFor();assert.match(await alert.innerText(),/last successful/);await percent(72);await yes('Last complete assignment');
     assert.deepEqual(await state(),{accepted:true,failed:true,progress:72});assert.deepEqual(requests.filter(k=>k!=='C1000'),prefix,'no misleading fallback or submission lookup');
     await retry(3);assert.deepEqual(requests.filter(k=>k!=='C1000'),[...prefix,'D3']);
   }else if(['omitted','envelope-no-data'].includes(name)){
     await done('C5');await percent(0);await empty.waitFor();assert.equal(await alert.count(),0);assert.deepEqual(requests.filter(k=>k!=='C1000'),[...prefix,'C5']);
   }else{
     await p.waitForFunction(()=>!document.querySelector('main [role=status]'));await frames();await percent(72);
     assert.equal(await alert.count(),0);assert.ok(consoleIssues.some(v=>/TypeError|not a function/.test(v)),consoleIssues);
   }
 }
 assert.deepEqual(bad,[]);assert.deepEqual(issues,[]);
 if(fixed)assert.deepEqual(consoleIssues.filter(v=>/TypeError|not a function|Unhandled|Invalid prop/.test(v)),[]);
 console.log(JSON.stringify({mode,name,requests,state:await state(),issues,consoleIssues,nonGET:0}));
 }finally{release();await p.close()}
}
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{const only=process.argv.slice(4),names=only.length?only:cases;for(let i=0;i<names.length;i+=2)await Promise.all(names.slice(i,i+2).map(n=>run(b,n)))}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
