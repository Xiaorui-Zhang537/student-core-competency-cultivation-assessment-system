// Candidate-only same-identity renewal test. This deliberately updates the mocked auth store,
// not a UI login/logout scenario. All route traffic is synthetic loopback GETs.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const dist = path.resolve(process.argv[2]), origin='http://127.0.0.1:39917';
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});
  let release,started;const hold=new Promise(r=>release=r), seen=new Promise(r=>started=r);
  const reads=[],unexpected=[],errors=[];
  try{
    const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
    await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('token','synthetic-first');localStorage.setItem('userId','99');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}},origin);
    p.on('pageerror',e=>errors.push(e.message)); await p.routeWebSocket('**/*',ws=>ws.close());
    await p.route('**/*',async r=>{
      const q=r.request(),u=new URL(q.url()),k=u.pathname;
      if(q.method()!=='GET'||u.origin!==origin){unexpected.push(q.method()+' '+k);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
      let data=[];
      if(k==='/api/users/profile')data={id:99,role:'STUDENT',username:'Fixture'};
      else if(k==='/api/students/dashboard')data={stats:{overallProgress:72},recentCourses:[{id:701,title:'Fixture'}],pendingAssignments:[]};
      else if(k==='/api/students/my-courses/paged'&&u.searchParams.get('size')==='1000'){reads.push('courses');data={items:[{id:701,title:'A'},{id:702,title:'B'}]}}
      else if(k==='/api/students/courses/701/participants'){reads.push('A');started();await hold;data={teachers:[{id:711,nickname:'Fixture Teacher'}],classmates:[]}}
      else if(k==='/api/students/courses/702/participants'){reads.push('B');data={teachers:[],classmates:[]}}
      else if(k.endsWith('/my')||k.endsWith('/paged'))data={items:[],total:0};
      else if(k.includes('count'))data=0;
      return r.fulfill({json:{code:200,message:'Success',data}});
    });
    await p.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});await p.getByText('72.00%',{exact:true}).waitFor();await seen;
    assert.deepEqual(reads,['courses','A']);
    const before=await p.evaluate(()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s;
      const a=s.get('auth');if(!a.isAuthenticated||a.user.username!=='Fixture')throw Error('expected mock identity');
      a.token='synthetic-renewed';localStorage.setItem('token','synthetic-renewed');return s.get('chat').loadingLists});
    assert.equal(before,true);release();
    await p.waitForFunction(()=>!document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('chat').loadingLists);
    const state=await p.evaluate(()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('chat');return [s.loadingLists,s.contacts.length,s.contactGroups.length]});
    assert.deepEqual(state,[false,0,0]);assert.deepEqual(reads,['courses','A']);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
    console.log(JSON.stringify({case:'same-synthetic-identity-renewal',before,state,reads,pageErrors:errors,nonGET:0}));
  }finally{release();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
