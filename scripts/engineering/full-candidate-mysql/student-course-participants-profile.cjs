// Synthetic read-only compiled student course detail. node SCRIPT DIST before|after [--smoke]
const assert=require('node:assert/strict'), path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const origin='http://127.0.0.1:39217', root=path.resolve(process.argv[2]),mode=process.argv[3];
assert(['before','after'].includes(mode));
const before=mode==='before', course='/api/courses/7',lessons='/api/lessons/course/7',progress=lessons+'/student-progress',percent='/api/students/courses/7/progress',summary='/api/students/assignments',materials='/api/files/related',people='/api/students/courses/7/participants',profile='/api/users/17/profile';
const rows=[{studentId:2,nickname:'Student Self'},{id:12,nickname:'Peer B'},{student_id:11,userName:'Peer A'},{nickname:'Peer No ID'}];
const skeleton='main .grid > .animate-pulse';
async function run(browser,s){
 const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});page.setDefaultTimeout(7500);
 const urls=[],writes=[],external=[],errors=[];let held;
 const wait=async fn=>{const end=Date.now()+7500;while(!await fn()){assert(Date.now()<end,'condition timeout '+s);await new Promise(r=>setTimeout(r,20))}};
 const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const reply=(r,d,status=200)=>r.fulfill({status,json:{code:status,message:'fixture',data:d}});
 const peers=()=>page.locator('main button[aria-label^="Peer"]').evaluateAll(es=>es.map(e=>e.getAttribute('aria-label')));
 const teacherMissing=['no teacher','participants fail'].includes(s);
 const empty=s==='only self'||s==='participants fail';
 const expectPeers=empty?[]:['Peer B','Peer A'];
 try{
 await page.addInitScript(()=>{window.EventSource=class{addEventListener(){}removeEventListener(){}close(){}};localStorage.setItem('token','synthetic');localStorage.setItem('userId','2');localStorage.setItem('locale','en-US');
 const open=XMLHttpRequest.prototype.open;window.__profileDone=false;XMLHttpRequest.prototype.open=function(method,url,...args){if(String(url).endsWith('/users/17/profile'))this.addEventListener('loadend',()=>window.__profileDone=true,{once:true});return open.call(this,method,url,...args)}});
 page.on('pageerror',e=>errors.push(e.message));await page.routeWebSocket('**/*',r=>r.close());
 await page.route('**/*',async r=>{
 const u=new URL(r.request().url()),k=u.pathname;if(u.origin!==origin){external.push(u.origin);return r.abort()}
 if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
 if(!k.startsWith('/api/')){const f=path.resolve(root,path.extname(k)?'.'+k:'index.html');return f.startsWith(root+path.sep)?r.fulfill({path:f}):r.abort()}
 urls.push(u);
 if(k==='/api/users/profile')return reply(r,{id:2,username:'Student Self',role:'STUDENT'});
 if(k===course)return reply(r,{id:7,title:'Course Seven',teacherName:'Course Instructor'});
 if(k===lessons)return reply(r,[{id:10,title:'First fixture lesson',orderIndex:1}]);
 if(k===progress)return reply(r,[{lessonId:10,progress:20}]);
 if(k===percent)return reply(r,{progress:20});
 if(k===summary)return reply(r,{items:[{status:'pending'}],total:1});
 if(k===materials)return reply(r,[{id:90,originalName:'reference.pdf',fileSize:200}]);
 if(k===people)return s==='participants fail'?reply(r,null,503):reply(r,{classmates:s==='only self'?[rows[0]]:rows,teachers:teacherMissing?[]:[{id:17,name:'Basic Tutor'}]});
 if(k===profile){held=r;return}
 return reply(r,/unread.*count/.test(k)?0:[]);
 });
 await page.goto(origin+'/student/courses/7',{waitUntil:'domcontentloaded'});
 await page.getByText('reference.pdf',{exact:true}).first().waitFor();
 await page.getByRole('heading',{name:'First fixture lesson'}).waitFor();
 const emptyHint=page.getByText('No enrolled students',{exact:true});
 if(!teacherMissing){
 await wait(()=>held);await frames();
 assert.deepEqual(await peers(),before?[]:expectPeers);assert.equal(await page.locator(skeleton).count(),before?8:0);
 if(empty)assert.equal(await emptyHint.count(),before?0:1);
 if(!before)assert(await page.getByText('Basic Tutor',{exact:true}).first().isVisible());
 if(s==='leave pending'){
 await page.getByRole('button',{name:'Course Assignments',exact:true}).click();await page.waitForURL('**/student/assignments?courseId=7');
 }
 await reply(held,s==='profile fail'?null:{name:'Detailed Tutor',city:'Fixture City'},s==='profile fail'?503:200);
 await page.waitForFunction(()=>window.__profileDone);await frames();
 if(s!=='leave pending')await page.getByText(s==='profile fail'?'Basic Tutor':'Detailed Tutor',{exact:true}).first().waitFor();
 }else await wait(async()=>JSON.stringify(await peers())===JSON.stringify(expectPeers)&&(!empty||await emptyHint.isVisible()));
 if(s!=='leave pending'){
 assert.deepEqual(await peers(),expectPeers);assert.equal(await page.getByRole('button',{name:'Student Self',exact:true}).count(),0);
 assert.equal(await emptyHint.count(),empty?1:0);
 }else assert.equal(await page.getByText('Detailed Tutor',{exact:true}).count(),0);
 const count=k=>urls.filter(u=>u.pathname===k).length;
 for(const k of [course,lessons,progress,percent,materials,people])assert.equal(count(k),1,k);
 if(s!=='leave pending')assert.equal(count(summary),1);
 assert.equal(count(profile),teacherMissing?0:1);
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS',mode,s,JSON.stringify({pendingPeerCount:teacherMissing?null:before?0:expectPeers.length,peopleGET:count(people),profileGET:count(profile)}));
 }finally{await page.close()}
}
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 for(const s of process.argv.includes('--smoke')?['slow success','profile fail']:['slow success','profile fail','only self','no teacher','participants fail','leave pending'])await run(b,s)
 }finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
