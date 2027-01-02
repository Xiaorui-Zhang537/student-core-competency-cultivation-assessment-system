// Before/after retention at the middle of the *current* student refresh.
// The same two complete snapshots (including ordering/role rows) and all-failed recovery
// are expected on both builds. Only the intermediate snapshot differs.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const dist=path.resolve(process.argv[2]), side=process.argv[3],origin='http://127.0.0.1:39919';
assert.ok(['before','after'].includes(side));
const saved=['A1 teacher','A1 peer','B1 teacher','B1 peer'];
const fresh=['A2 teacher','A2 peer','B2 teacher','B2 peer'];
const recovered=['A4 teacher','A4 peer','B4 teacher','B4 peer'];
const member=(id,nickname)=>({id,nickname,avatar:'/stub.png'});
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const rows=(course,n)=>({teachers:[member(71,course+n+' teacher')],classmates:[member(99,'Self'),member(72,course+n+' peer')]});
const readStore=()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('chat');return{
 loading:s.loadingLists,flat:s.contacts.map(x=>x.name),groups:s.contactGroups.map(x=>[x.courseId,x.students.map(y=>y.name)])}};
(async()=>{const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});
 let release,seen;const waiting=new Promise(r=>release=r),started=new Promise(r=>seen=r);
 const hits=[],bad=[],errors=[];let membership=0,A=0,B=0,failed=0;
 try{const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}});
  await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('token','synthetic');localStorage.setItem('userId','99');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}},origin);
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close());
  await p.route('**/*',async route=>{const q=route.request(),u=new URL(q.url()),k=u.pathname;
   if(q.method()!=='GET'||u.origin!==origin){bad.push(q.method()+' '+k);return route.abort()}
   if(k==='/stub.png')return route.fulfill({contentType:'image/png',body:pixel});
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?route.fulfill({path:f}):route.abort()}
   let data=[],status=200;
   if(k==='/api/users/profile')data={id:99,role:'STUDENT',username:'Fixture'};
   else if(k==='/api/students/dashboard')data={stats:{overallProgress:72},recentCourses:[{id:701,title:'Fixture'}],pendingAssignments:[],recentGrades:[]};
   else if(k==='/api/students/my-courses/paged'&&u.searchParams.get('size')==='1000'){hits.push('C'+ ++membership);data={items:[{id:701,title:'A'},{id:702,title:'B'}]}}
   else if(k==='/api/students/courses/701/participants'){hits.push('A'+ ++A);if(A===3){status=503;failed++}data=rows('A',A)}
   else if(k==='/api/students/courses/702/participants'){hits.push('B'+ ++B);if(B===2){seen();await waiting}if(B===3){status=503;failed++}data=rows('B',B)}
   else if(k.endsWith('/my')||k.endsWith('/paged'))data={items:[],total:0};else if(k.includes('count'))data=0;
   return route.fulfill({status,json:{code:status,data}});
  });
  const state=()=>p.evaluate(readStore);
  async function complete(expected){await p.waitForFunction(x=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('chat');return !s.loadingLists&&s.contacts.map(y=>y.name).join('/')===x},expected.join('/'));
   const got=await state();assert.deepEqual(got.flat,expected);assert.deepEqual(got.groups,expected.length?[['701',expected.slice(0,2)],['702',expected.slice(2)]]:[]);return got}
  const open=async()=>{await p.getByRole('button',{name:'Chat',exact:true}).first().click();await p.getByRole('dialog').getByRole('button',{name:'Contacts',exact:true}).click()};
  const reopen=async()=>{await p.getByRole('dialog').getByRole('button',{name:'✕',exact:true}).click();await p.getByRole('dialog').waitFor({state:'detached'});await open()};
  await p.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});await p.getByText('72.00%',{exact:true}).waitFor();
  const initial=await complete(saved);await open();await started;
  const mid=await state();assert.equal(mid.loading,true);
  assert.deepEqual(mid.flat,side==='after'?saved:fresh.slice(0,2));assert.deepEqual(mid.groups,side==='after'?initial.groups:[]);
  release();const second=await complete(fresh);await p.getByRole('dialog').getByText('B2 peer',{exact:true}).waitFor();
  await reopen();const empty=await complete([]);assert.equal(failed,2);
  await reopen();const last=await complete(recovered);await p.getByRole('dialog').getByText('B4 peer',{exact:true}).waitFor();
  assert.deepEqual(hits,['C1','A1','B1','C2','A2','B2','C3','A3','B3','C4','A4','B4']);assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);
  console.log(JSON.stringify({side,initial,mid,second,empty,last,hits,nonGET:0,pageErrors:errors,expected503:failed}))
 }finally{release();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
