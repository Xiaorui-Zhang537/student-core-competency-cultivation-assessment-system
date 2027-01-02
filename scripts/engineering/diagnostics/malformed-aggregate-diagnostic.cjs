// Exact compiled SPA, loopback intercepted synthetic GETs only; validates inherited malformed aggregate behavior.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const dist=path.resolve(process.argv[2]),mode=process.argv[3],origin='http://127.0.0.1:39914';
const agg='/api/students/dashboard',courses='/api/students/my-courses/paged';
const snapshot={stats:{overallProgress:72,activeCourses:1,pendingAssignments:1,averageScore:4,totalStudyTime:0,weeklyStudyTime:0,unreadNotifications:0},recentCourses:[{id:88,title:'Last complete course'}],pendingAssignments:[{id:77,title:'Last complete assignment',courseTitle:'Fixture',dueDate:'2099-01-01T12:00:00Z'}],recentNotifications:[],recentGrades:[]};
async function run(b,name){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}});
 const issues=[],consoleIssues=[],bad=[],requests=[];let hit=0;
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
 if(k===agg){const n=++hit;requests.push('D'+n);key='D'+n;if(n===1)data=snapshot;else if(name==='omitted')data={};else if(name==='envelope-no-data')data=undefined;else if(name==='nonarray')data={...snapshot,pendingAssignments:{unexpected:true}};else if(name==='valid-empty')data={...snapshot,stats:{...snapshot.stats,overallProgress:73,pendingAssignments:0},pendingAssignments:[]};else assert.fail(name)}
 else if(k===courses){const size=u.searchParams.get('size');requests.push('C'+size);data={items:size==='5'?[]:[{id:99,title:'Destination course'}],total:size==='5'?0:1,page:1,size:Number(size),totalPages:1}}
 else if(/^\/api\/assignments\/\d+\/submission$/.test(k)){requests.push(k);data=undefined}
 else if(k==='/api/users/profile')data={id:99,role:'STUDENT',username:'Fixture'};
 else if(k.endsWith('/paged'))data={items:[],total:0};else if(k.includes('count'))data=0;
 return r.fulfill({headers:key?{'X-Fixture':key}:{},json:{code:200,message:'Success',...(data===undefined?{}:{data})}});
 });
 const done=key=>p.waitForFunction(key=>window.fixtureDone.includes(key),key),yes=text=>p.getByText(text,{exact:true}).first().waitFor();
 await p.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});await done('D1');await yes('72.00%');await yes('Last complete assignment');
 await p.getByRole('button',{name:/^(Courses|My Courses)$/}).first().click();await p.waitForURL('**/student/courses');await yes('Destination course');
 await p.getByRole('button',{name:'Dashboard',exact:true}).first().click();await done('D2');
 // Wait for the fallback (normally immediate), stale UI update, and Vue handler.
 await p.waitForFunction(()=>!Array.from(document.querySelectorAll('main [role=status]')).some(x=>x.textContent.includes('Loading dashboard')));
 await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
 const state=await p.evaluate(()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('student');return {
  progress:[...document.querySelectorAll('main div.text-4xl')].map(x=>x.textContent.trim()),
  titleRows:[...document.querySelectorAll('main h4')].map(x=>x.textContent.trim()),
  retry:document.querySelectorAll('main [role=alert] button').length,empty:document.querySelector('main')?.innerText.includes('No upcoming assignments.'),
  accepted:s.hasDashboardSnapshot,failed:s.dashboardReadFailed,storeProgress:s.dashboardData.overallProgress}} );
 if(name==='nonarray'){assert.equal(state.storeProgress,72);assert.equal(state.retry,0);assert.equal(state.failed,false);assert.ok(state.titleRows.includes('Last complete assignment'))}
 else{assert.equal(state.storeProgress,name==='valid-empty'?73:0);assert.equal(state.retry,0);assert.equal(state.failed,false);assert.equal(state.empty,true);assert.ok(!state.titleRows.includes('Last complete assignment'));assert.deepEqual(issues,[])}
 assert.equal(hit,2);assert.deepEqual(bad,[]);
 console.log(JSON.stringify({mode,name,requests,state,issues,consoleIssues,nonGET:0}));
 }finally{await p.close()}
}
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{await Promise.all(['valid-empty','omitted','envelope-no-data','nonarray'].map(n=>run(b,n)))}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
