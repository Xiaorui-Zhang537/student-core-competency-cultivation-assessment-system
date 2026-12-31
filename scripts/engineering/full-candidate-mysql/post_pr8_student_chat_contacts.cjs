// Paired compiled student chat/contact ownership. Usage: node runner DIST before|after [case].
// All requests use isolated synthetic loopback browser responses. No app state is injected.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const [dir,label,caseName]=process.argv.slice(2),dist=path.resolve(dir),origin='http://127.0.0.1:39916';
const after=label==='after';assert.ok(after||label==='before');
const cases=after?['late-roster','loading-owner','late-course','late-recent','late-recent-failure','late-system','late-system-failure','empty-recover','failure-recover','partial-recover','same-member','third-owner']:['late-roster','loading-owner','empty-recover','failure-recover','partial-recover','same-member'];
const makeGate=()=>{let release;const wait=new Promise(r=>release=r);return {wait,release}};
const courses=[{id:701,title:'Synthetic Course A'},{id:702,title:'Synthetic Course B'}];
const paged=items=>({items,total:items.length,page:1,size:1000,totalPages:1});
const names=['Prior A','Prior B','Current A','Current B'];
const contact=(name,id)=>({id,nickname:name,username:'synthetic-'+id});
async function run(b,name){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}});
 const gateOld=makeGate(),gateNew=makeGate(),requests=[],allApi=[],bad=[],errors=[],consoleIssues=[];
 let membership=0,pA=0,pB=0,recent=0,system=0;const started=new Set();
 const oldStage=name.startsWith('late-recent')?'R':name.startsWith('late-system')?'N':name==='late-course'?'C':'A';
 const race= /^(late|loading|third)/.test(name);
 const waitStart=async k=>{const end=Date.now()+15000;while(!started.has(k)){if(Date.now()>end)throw Error('Missing request '+k);await new Promise(r=>setTimeout(r,20))}};
 const last=(s,n)=>assert.equal(s[s.length-1],n);
 const recentRows=n=>paged([{id:800+n,peerId:820+n,peerUsername:'Recent '+n,lastContent:'Recent '+n,unread:0}]);
 const systemRows=n=>paged([{id:850+n,type:'SYSTEM',title:'Notice '+n,content:'Fixture',isRead:true}]);
 const settled=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
 const state=()=>p.evaluate(()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('chat');return {
   loading:s.loadingLists,recent:s.recentConversations.map(x=>x.peerName),system:s.systemMessages.map(x=>x.title),groups:s.contactGroups.map(g=>({id:g.courseId,students:g.students.map(x=>x.name)})),contacts:s.contacts.map(x=>x.name)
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
   let data=[],key='',status=200;
   allApi.push(k+u.search);
   if(k==='/api/chat/conversations/my'){
     const n=++recent;key='R'+n;started.add(key);if(n===1&&race&&oldStage==='R')await gateOld.wait;
     status=n===1&&name==='late-recent-failure'?503:200;data=recentRows(n);
   }else if(k==='/api/notifications/my'){
     const n=++system;key='N'+n;started.add(key);if(n===1&&race&&oldStage==='N')await gateOld.wait;
     status=n===1&&name==='late-system-failure'?503:200;data=systemRows(n);
   }else if(k==='/api/students/my-courses/paged'&&u.searchParams.get('size')==='1000'){
     const n=++membership;key='C'+n;requests.push(key);started.add(key);
     if(n===1&&race&&oldStage==='C')await gateOld.wait;
     status=n===2&&name==='failure-recover'?503:200;data=paged(n===2&&name==='empty-recover'?[]:courses);
   }else if(k==='/api/students/courses/701/participants'){
     const n=++pA;key='A'+n;requests.push(key);started.add(key);
     if(n===1&&race&&oldStage==='A')await gateOld.wait;
     if(n===2&&(name==='loading-owner'||name==='third-owner'))await gateNew.wait;
     status=n===2&&name==='partial-recover'?503:200;
     data={teachers:[contact(name==='same-member'?'Same':(n===1&&race&&oldStage==='A'?'Prior A':'Current A'),name==='same-member'?777:(n===1&&race&&oldStage==='A'?711:721))],classmates:[contact('Self',99)]};
   }else if(k==='/api/students/courses/702/participants'){
     const n=++pB;key='B'+n;requests.push(key);started.add(key);
     const old=!after&&race&&(name==='late-roster'?n===2:n===1);
     data={teachers:[contact(name==='same-member'?'Same':old?'Prior B':'Current B',name==='same-member'?777:old?712:722)],classmates:[]};
   }else if(k==='/api/students/dashboard')data={stats:{overallProgress:72},recentCourses:[{id:701,title:'Dashboard fixture'}],pendingAssignments:[],recentGrades:[]};
   else if(k==='/api/users/profile')data={id:99,role:'STUDENT',username:'Fixture'};
   else if(/\/api\/users\/\d+\/profile$/.test(k))data={id:Number(k.split('/')[3])};
   else if(k==='/api/chat/conversations/my'||k==='/api/notifications/my'||k.endsWith('/paged'))data=paged([]);
   else if(k.includes('count'))data=0;
   return r.fulfill({status,headers:key?{'X-Fixture':key}:{},json:{code:200,message:'Success',data}});
  });
  const open=async()=>{await p.getByRole('button',{name:'Chat',exact:true}).first().click();const dlg=p.getByRole('dialog');await dlg.waitFor();await dlg.getByRole('button',{name:'Contacts',exact:true}).click();return dlg};
  const close=async()=>{await p.getByRole('dialog').getByRole('button',{name:'✕',exact:true}).click();await p.getByRole('dialog').waitFor({state:'detached'})};
  const settledContacts=async(expected)=>{await waitStore(expected.join(','));const now=await state();assert.deepEqual(now.contacts,expected);return now};
  const beforeFinish=async()=>{await done(oldStage+'1');await settled()};
  await p.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});await ready('72.00%');
  if(race){
    await waitStart(oldStage+'1');await settled();assert.equal((await state()).loading,true);
    assert.equal(await p.getByRole('dialog').count(),0);
    const dialog=await open();await waitStart(oldStage+'2');
    if(name==='loading-owner'||name==='third-owner'){
      assert.deepEqual(requests,['C1','A1','C2','A2']);
      if(name==='third-owner'){
        await close();await open();await done('B1');await settledContacts(['Current A','Current B']);
        gateNew.release();await done('A2');gateOld.release();await beforeFinish();await settledContacts(['Current A','Current B']);
        assert.deepEqual(requests,['C1','A1','C2','A2','C3','A3','B1']);
      }else{
        gateOld.release();await beforeFinish();
        if(after){assert.deepEqual(requests,['C1','A1','C2','A2']);const current=await state();assert.equal(current.loading,true);assert.deepEqual(current.groups,[]);assert.deepEqual(current.contacts,[])}
        else{await done('B1');await ready('Prior A');await settledContacts(['Prior A','Prior B'])}
        gateNew.release();await done(after?'B1':'B2');await ready('Current A');await waitStore('Current A,Current B');
        assert.deepEqual((await state()).contacts,after?['Current A','Current B']:['Prior A','Prior B','Current A','Current B']);
      }
    }else{
      await done('B1');await ready('Current A');await ready('Current B');await settledContacts(['Current A','Current B']);
      const pre=await state(),count=allApi.length,occ=[recent,system,membership,pA,pB];
      gateOld.release();await beforeFinish();
      if(after){
        await settledContacts(['Current A','Current B']);const post=await state();assert.deepEqual(pre,post);
        assert.deepEqual(post.recent,['Recent 2']);assert.deepEqual(post.system,['Notice '+system]);
        assert.deepEqual([recent,system,membership,pA,pB],occ,'no obsolete fan-out');assert.equal(await dialog.getByText('Prior A',{exact:true}).count(),0);
      }else{
        await done('B2');await ready('Prior A');await ready('Prior B');await waitStore('Prior A,Prior B');
        assert.deepEqual((await state()).contacts,['Current A','Current B','Prior A','Prior B']);
        assert.equal(await dialog.getByText('Current A',{exact:true}).count(),0);
      }
    }
  }else{
    await done('B1');const expected=name==='same-member'?['Same','Same']:['Current A','Current B'];
    await settledContacts(expected);await open();
    await done('C2');if(name==='partial-recover'||name==='same-member')await done('B2');
    const second=name==='partial-recover'?['Current B']:name==='same-member'?expected:[];
    await settledContacts(second);await close();await open();await done('C3');
    await done(name==='same-member'||name==='partial-recover'?'B3':'B2');await settledContacts(expected);await ready(expected[0]);
    assert.equal(recent,3);assert.equal(system,3);assert.equal(membership,3);
  }
  assert.deepEqual(bad,[]);assert.deepEqual(errors,[]);
  const expected503=/failure|partial/.test(name);
  assert.deepEqual(consoleIssues.filter(x=>!(expected503&&(/503|Failed to load resource/.test(x)))),[]);
  console.log(JSON.stringify({label,name,state:await state(),requests,allApi,counts:{recent,system,membership,pA,pB},nonGET:0,pageerrors:errors,consoleIssues}));
 }finally{gateOld.release();gateNew.release();await p.close()}
}
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});
try{for(const n of caseName?[caseName]:cases)await run(b,n)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
