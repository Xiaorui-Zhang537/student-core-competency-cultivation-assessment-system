// Exact compiled SPA, loopback intercepted synthetic GETs only; read-only display diagnostic, no scoring operation.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const dist=path.resolve(process.argv[2]),mode=process.argv[3],origin='http://127.0.0.1:39914';
// The shared chat store independently lists memberships at size=1000 on shell startup.
// Retain it in the raw log, exclude only that unrelated read from dashboard-path assertions.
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
 if(k===agg){++hit;key='D1';requests.push(key);data={...snapshot,stats:{...snapshot.stats,pendingAssignments:0},pendingAssignments:[], ...(name==='positive'?{abilityOverallScore:84.6}:name==='zero'?{abilityOverallScore:0}:{})}}
 else if(k===courses){const size=u.searchParams.get('size');requests.push('C'+size);data={items:size==='5'?[]:[{id:99,title:'Destination course'}],total:size==='5'?0:1,page:1,size:Number(size),totalPages:1}}
 else if(/^\/api\/assignments\/\d+\/submission$/.test(k)){requests.push(k);data=undefined}
 else if(k==='/api/users/profile')data={id:99,role:'STUDENT',username:'Fixture'};
 else if(k.endsWith('/paged'))data={items:[],total:0};else if(k.includes('count'))data=0;
 return r.fulfill({headers:key?{'X-Fixture':key}:{},json:{code:200,message:'Success',...(data===undefined?{}:{data})}});
 });
 const done=key=>p.waitForFunction(key=>window.fixtureDone.includes(key),key),yes=text=>p.getByText(text,{exact:true}).first().waitFor();

 await p.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});await done('D1');await yes('72.00%');await yes('Last complete course');
 const cards=await p.locator('main div.text-3xl.font-bold').allTextContents();
 const state=await p.evaluate(()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('student');return {accepted:s.hasDashboardSnapshot,failed:s.dashboardReadFailed,progress:s.dashboardData.overallProgress,hasScore:Object.hasOwn(s.dashboardData,'abilityOverallScore')}});
 assert.deepEqual(requests.filter(k=>k!=='C1000'),['D1']);assert.equal(hit,1);assert.deepEqual(state,{accepted:true,failed:false,progress:72,hasScore:false});
 assert.equal(cards.length,4);assert.equal(cards.some(v=>v.trim()==='84.6'),false);assert.equal(await p.getByText('Ability Radar',{exact:true}).count(),0);
 assert.deepEqual(issues,[]);assert.deepEqual(bad,[]);console.log(JSON.stringify({mode,name,cards,state,requests,pageerrors:issues,nonGET:bad.length}));
 }finally{await p.close()}
}
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const n of ['positive','zero','omitted'])await run(b,n)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
