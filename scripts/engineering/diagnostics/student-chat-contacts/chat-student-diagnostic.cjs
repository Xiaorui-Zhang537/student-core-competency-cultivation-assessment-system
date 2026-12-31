// Read-only paired diagnostic of ordinary student Chat -> Contacts.
// All requests use isolated synthetic loopback browser responses. No app state is injected.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const [dir,label,caseName]=process.argv.slice(2),dist=path.resolve(dir),origin='http://127.0.0.1:39916';
const cases=['late-roster','loading-owner'];
const makeGate=()=>{let release;const wait=new Promise(r=>release=r);return {wait,release}};
const courses=[{id:701,title:'Synthetic Course A'},{id:702,title:'Synthetic Course B'}];
const paged=items=>({items,total:items.length,page:1,size:1000,totalPages:1});
const names=['Prior A','Prior B','Current A','Current B'];
const contact=(name,id)=>({id,nickname:name,username:'synthetic-'+id});
async function run(b,name){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}});
 const gateOld=makeGate(),gateNew=makeGate(),requests=[],allApi=[],bad=[],errors=[],consoleIssues=[];
 let membership=0,pA=0,pB=0;
 const settled=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
 const state=()=>p.evaluate(()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('chat');return {
   loading:s.loadingLists,groups:s.contactGroups.map(g=>({id:g.courseId,students:g.students.map(x=>x.name)})),contacts:s.contacts.map(x=>x.name)
 }});
 const seen=(key)=>p.waitForFunction(k=>window.fixtureOpened.includes(k),key);
 const done=k=>p.waitForFunction(key=>window.fixtureDone.includes(key),k);
 const ready=t=>p.getByText(t,{exact:true}).last().waitFor();
 const waitStore=(expected)=>p.waitForFunction(v=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('chat');return !s.loadingLists&&s.contactGroups.map(g=>g.students[0]?.name).join(',')===v},expected);
 try {
  p.setDefaultTimeout(16000);
  await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('token','fixture-only');localStorage.setItem('userId','99');localStorage.setItem('locale','en-US');
   localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none');window.EventSource=class{addEventListener(){}close(){}};
   window.fixtureDone=[];window.fixtureOpened=[];
   const X=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(method,url,...args){
    const u=new URL(url,location.href),k=u.pathname;if(/\/students\/courses\/\d+\/participants$/.test(k)){const n=window.fixtureOpened.filter(x=>x.startsWith(k+'#')).length+1;window.fixtureOpened.push(k+'#'+n)}
    this.addEventListener('loadend',()=>{const k=this.getResponseHeader('X-Fixture');if(k)window.fixtureDone.push(k)},{once:true});return X.call(this,method,url,...args)};
  },origin);
  p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error')consoleIssues.push(m.text())});
  await p.routeWebSocket('**/*',ws=>ws.close());
  await p.route('**/*',async r=>{
   const q=r.request(),u=new URL(q.url()),k=u.pathname;
   if(q.method()!=='GET'||u.origin!==origin){bad.push(q.method()+' '+u.origin+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   let data=[],key='';
   allApi.push(k+u.search);
   if(k==='/api/students/my-courses/paged'&&u.searchParams.get('size')==='1000'){
    const n=++membership;key='C'+n;requests.push(key);data=paged(courses);
   }else if(k==='/api/students/courses/701/participants'){
    const n=++pA;key='A'+n;requests.push(key);
    if(n===1)await gateOld.wait;else if(n===2&&name==='loading-owner')await gateNew.wait;else assert.equal(n,2);
    data={teachers:[contact(n===1?'Prior A':'Current A',n===1?711:721)],classmates:[]};
   }else if(k==='/api/students/courses/702/participants'){
    const n=++pB;key='B'+n;requests.push(key);
    const old=name==='late-roster'?n===2:n===1;
    data={teachers:[contact(old?'Prior B':'Current B',old?712:722)],classmates:[]};
   }else if(k==='/api/students/dashboard')data={stats:{overallProgress:72},recentCourses:[{id:701,title:'Dashboard fixture'}],pendingAssignments:[],recentGrades:[]};
   else if(k==='/api/users/profile')data={id:99,role:'STUDENT',username:'Fixture'};
   else if(/\/api\/users\/\d+\/profile$/.test(k))data={id:Number(k.split('/')[3])};
   else if(k==='/api/chat/conversations/my'||k==='/api/notifications/my'||k.endsWith('/paged'))data=paged([]);
   else if(k.includes('count'))data=0;
   return r.fulfill({headers:key?{'X-Fixture':key}:{},json:{code:200,message:'Success',data}});
  });
  const first='/api/students/courses/701/participants#1',second='/api/students/courses/701/participants#2';
  await p.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});
  await ready('72.00%');await seen(first);await settled();
  assert.deepEqual(requests,['C1','A1']);
  const beforeOpen=await state();assert.equal(beforeOpen.loading,true);assert.equal(await p.getByRole('dialog').count(),0);
  await p.getByRole('button',{name:'Chat',exact:true}).first().click();
  const dialog=p.getByRole('dialog');await dialog.waitFor();
  await dialog.getByRole('button',{name:'Contacts',exact:true}).click();
  await seen(second);
  if(name==='late-roster'){
   await done('B1');await ready('Current A');await ready('Current B');await waitStore('Current A,Current B');
   const whileOldHeld=await state();
   assert.deepEqual(requests,['C1','A1','C2','A2','B1']);
   assert.deepEqual(whileOldHeld.contacts,['Current A','Current B']);assert.equal(whileOldHeld.loading,false);
   gateOld.release();await done('B2');await ready('Prior A');await ready('Prior B');await waitStore('Prior A,Prior B');
   const afterOld=await state();
   assert.deepEqual(requests,['C1','A1','C2','A2','B1','B2']);
   assert.deepEqual(afterOld.contacts,['Current A','Current B','Prior A','Prior B']);
   assert.equal(await dialog.getByText('Current A',{exact:true}).count(),0);
   console.log(JSON.stringify({label,name,beforeOpen,whileOldHeld,afterOld,requests,allApi,nonGET:bad.length,pageerrors:errors,consoleIssues}));
  }else{
   await settled();assert.deepEqual(requests,['C1','A1','C2','A2']);assert.equal((await state()).loading,true);
   gateOld.release();await done('B1');await ready('Prior A');await waitStore('Prior A,Prior B');
   const whileNewestHeld=await state();assert.equal(whileNewestHeld.loading,false);
   assert.deepEqual(whileNewestHeld.contacts,['Prior A','Prior B']);
   assert.deepEqual(requests,['C1','A1','C2','A2','B1']);
   gateNew.release();await done('B2');await ready('Current A');await waitStore('Current A,Current B');
   const afterNewest=await state();
   assert.deepEqual(requests,['C1','A1','C2','A2','B1','B2']);
   assert.deepEqual(afterNewest.contacts,['Prior A','Prior B','Current A','Current B']);
   console.log(JSON.stringify({label,name,beforeOpen,whileNewestHeld,afterNewest,requests,allApi,nonGET:bad.length,pageerrors:errors,consoleIssues}));
  }
  assert.deepEqual(bad,[]);assert.deepEqual(errors,[]);assert.deepEqual(consoleIssues,[]);
 }finally{gateOld.release();gateNew.release();await p.close()}
}
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});
try{for(const n of caseName?[caseName]:cases)await run(b,n)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
