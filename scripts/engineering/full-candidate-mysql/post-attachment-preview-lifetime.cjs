// node post-attachment-preview-lifetime.cjs DIST before|after [--smoke]. Synthetic GETs only.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const root=path.resolve(process.argv[2]),after=process.argv[3]==='after',smoke=process.argv.includes('--smoke');
assert(['before','after'].includes(process.argv[3]));
const origin='http://127.0.0.1:39890', image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jaisAAAAASUVORK5CYII=','base64');
const files=[{id:10,originalName:'First.png',mimeType:'image/png'},{id:20,originalName:'Normal note.pdf',mimeType:'application/pdf'},{id:30,originalName:'Last.png',mimeType:'image/png'}];
const post={id:71,title:'Practice discussion',content:'A synthetic discussion',category:'学习讨论',authorId:19};
async function run(b,role,scenario){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce'});p.setDefaultTimeout(10000);
 const attachments=[], reads=[],writes=[],outside=[],errors=[];let blocked, second; const bounded=process.argv.includes('--bounded');
 const base={TEACHER:'/teacher/community',STUDENT:'/student/community',ADMIN:'/admin/moderation/center'}[role];
 const wait=async(f,msg)=>{let t=Date.now();while(!await f()){assert(Date.now()-t<10000,msg);await new Promise(r=>setTimeout(r,20))}};
 const json=(r,data)=>r.fulfill({json:{code:200,data}});
 const png=(r,valid=true)=>r.fulfill({contentType:'image/png',body:valid?image:Buffer.from('invalid image fixture')});
 try{
 await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','synthetic');window.EventSource=class{addEventListener(){}close(){}};
 const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
 window.__urls={created:[],revoked:[],late:false};
 const blob=Response.prototype.blob;
 Response.prototype.blob=async function(){const data=await blob.call(this);if(this.headers.get('x-fixture-late'))window.__urls.late=true;return data};
 const open=XMLHttpRequest.prototype.open;
 XMLHttpRequest.prototype.open=function(...args){this.addEventListener('loadend',()=>{if(this.getResponseHeader('x-fixture-late'))window.__urls.late=true},{once:true});return open.apply(this,args)};
 URL.createObjectURL=function(blob){const u=create(blob);if(blob.type==='image/png')window.__urls.created.push(u);return u};
 URL.revokeObjectURL=function(u){if(window.__urls.created.includes(u))window.__urls.revoked.push(u);return revoke(u)};
 });
 p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',r=>r.close());
 await p.route('**/*',async r=>{
 const u=new URL(r.request().url()),k=u.pathname;if(u.protocol==='blob:')return r.continue();
 if(r.request().method()!=='GET'){writes.push(k);return r.abort()}if(u.origin!==origin){outside.push(u.origin);return r.abort()}
 if(!k.startsWith('/api/')){const f=path.resolve(root,path.extname(k)?'.'+k:'index.html');return f.startsWith(root+path.sep)?r.fulfill({path:f}):r.abort()}
 if(k==='/api/users/profile')return json(r,{id:7,role,username:'Fixture'});
 if(k==='/api/community/posts/71')return json(r,post);
 if(k==='/api/community/posts/71/comments')return json(r,{items:[],total:0});
 if(k==='/api/community/posts')return json(r,{items:[post],total:1,page:1,size:10});
 if(k==='/api/files/related'&&u.searchParams.get('purpose')==='community_post'){
 attachments.push(Object.fromEntries(u.searchParams));if(scenario==='list-late'){blocked=r;return}return json(r,files)
 }
 const m=k.match(/^\/api\/files\/(\d+)\/preview$/);
 if(m){const id=Number(m[1]);reads.push(id);
 if(scenario==='blob-late'&&id===10&&!blocked){blocked=r;return}
 if(bounded&&scenario==='blob-late'&&id===30){second=r;return}
 if(['decode','recover'].includes(scenario)&&id===10)return png(r,reads.filter(n=>n===10).length>(scenario==='decode'?2:1));
 return png(r)}
 return json(r,k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[]);
 });
 const state=()=>p.evaluate(()=>window.__urls);
 const main=p.locator('main'),back=main.getByRole('button',{name:'Back to Community',exact:true});
 await p.goto(origin+base,{waitUntil:'domcontentloaded'});
 await main.getByRole('heading',{name:post.title,exact:true}).first().click();await back.waitFor();
 if(scenario==='list-late'||scenario==='blob-late')await wait(()=>blocked,'held request missing');
 else{
 await main.getByText('Normal note.pdf',{exact:true}).waitFor();
 await wait(()=>p.evaluate(()=>Array.from(document.querySelectorAll('main img')).some(im=>im.src.startsWith('blob:')&&im.naturalWidth===1&&im.parentElement.innerText.includes('Last.png'))),'Last.png not decoded');
 if(scenario==='normal'||scenario==='recover')await wait(()=>p.evaluate(()=>Array.from(document.querySelectorAll('main img')).filter(im=>im.src.startsWith('blob:')&&im.naturalWidth===1).length===2),'First.png not decoded');
 if(scenario==='decode')await wait(async()=>after?(await state()).revoked.length>=2:reads.filter(n=>n===10).length>=3,'decode handling');
 }
 if(bounded&&scenario==='blob-late')await wait(()=>second,'second held preview missing');
 await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+base);await main.getByRole('heading',{name:post.title,exact:true}).first().waitFor();
 if(scenario==='list-late')await blocked.fulfill({json:{code:200,data:files},headers:{'x-fixture-late':'1'}});
 if(bounded&&scenario==='blob-late'){await back.waitFor({state:'detached'});const received=p.waitForResponse(res=>res.request()===second.request());await png(second);await (await received).finished()}
 if(scenario==='blob-late')await blocked.fulfill({body:image,contentType:'image/png',headers:{'x-fixture-late':'1'}});
 if(['list-late','blob-late'].includes(scenario))await wait(async()=>(await state()).late,'held response not consumed');
 if(!after&&['list-late','blob-late'].includes(scenario))await wait(async()=>(await state()).created.length>=2,'late baseline allocation');
 await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const {created,revoked}=await state();
 if(after)assert.deepEqual([...revoked].sort(),[...created].sort());else assert.equal(revoked.length,0);
 assert.equal(new Set(created).size,created.length);
 assert.deepEqual(attachments,[{purpose:'community_post',relatedId:'71'}]);
 assert(!reads.includes(20));
 if(after){const exp={normal:[10,30],'blob-late':bounded?[10,30]:[10],'list-late':[],decode:[10,10,30],recover:[10,10,30]}[scenario];assert.deepEqual([...reads].sort(),[...exp].sort());assert.equal(created.length,{normal:2,'blob-late':0,'list-late':0,decode:3,recover:3}[scenario])}
 assert.deepEqual(writes,[]);assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
 console.log('PASS',role,scenario,{reads,created:created.length,revoked:revoked.length});
 }finally{await p.close()}
}
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 for(const s of smoke?['normal','blob-late']:['normal','blob-late','list-late','decode','recover'])await run(b,'TEACHER',s);
 if(!smoke)for(const role of ['STUDENT','ADMIN'])await run(b,role,'normal')
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
