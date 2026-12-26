// node community-list-read-order.cjs DIST before|after [--smoke]. Synthetic loopback only.
const assert = require('node:assert/strict'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after';
assert(['before','after'].includes(mode));
const origin = 'http://127.0.0.1:39176', list = '/api/community/posts';
const rows = (label,count) => ({items:Array.from({length:Math.min(count,10)},(_,i)=>({
  id:i+1,title:label+' '+(i+1),category:'学习讨论',content:'Synthetic',createdAt:'2026-10-01T00:00:00Z',
})),total:count});
async function run(browser,role) {
 const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1200,height:800}});
 const errors=[],writes=[],reads=[],pending=[]; let hold=false, syntheticLike;
 try {
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','synthetic');window.EventSource=class{addEventListener(){}close(){}}});
  await page.routeWebSocket('**/*',ws=>ws.close());
  await page.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname;
   if(process.argv.includes('--mutation-control') && u.origin===origin && req.method()==='POST' && k===list+'/1/like'){syntheticLike=r;return}
   if(req.method()!=='GET'){writes.push(req.method()+' '+k);return r.abort()}
   if(u.origin!==origin)return r.abort();
   if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');
    return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort();
   }
   const ok=data=>r.fulfill({json:{code:200,data}});
   if(k==='/api/users/profile')return ok({id:12,username:'Fixture',role});
   if(k===list){
    reads.push(Object.fromEntries(u.searchParams));
    if(hold){pending.push(r);return}
    return ok(rows('Initial',12));
   }
   return ok(k.endsWith('/stats')?{}:k.includes('unread-count')?0:[]);
  });
  const main=page.getByRole('main'),h=x=>main.getByRole('heading',{name:x,exact:true});
  const btn=x=>main.getByRole('button',{name:x,exact:true}).first();
  const alert=main.getByRole('alert').filter({has:page.getByRole('button',{name:'重试'})});
  const paint=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  async function start(action,query){
   const i=reads.length; const received=page.waitForRequest(r=>new URL(r.url()).pathname===list);
   await Promise.all([received,action()]);
   for(let n=0;n<100&&!pending[i-1];n++)await new Promise(r=>setTimeout(r,10));
   assert.ok(pending[i-1],'missing held GET '+i);
   assert.deepEqual(reads[i],{page:'1',size:'10',orderBy:'latest',...query}); return pending[i-1];
  }
  async function settle(r,data,status=200){
   const done=page.waitForResponse(v=>v.request()===r.request());
   await r.fulfill({status,json:status===200?{code:200,data}:{message:data}});
   await (await done).finished();await paint();
  }
  const category=name=>start(()=>btn(name).press('Enter'),{category:name});
  await page.goto(origin+({STUDENT:'/student/community',TEACHER:'/teacher/community',ADMIN:'/admin/moderation/center'}[role]),{waitUntil:'networkidle'});
  await h('Initial 1').waitFor(); assert.equal(reads.length,1);hold=true;
  // A -> B -> A, with a late success and a late empty result.
  const a1=await category('学习讨论'),b=await category('作业求助'),a2=await category('学习讨论');
  await settle(a2,rows('Current A',13));await h('Current A 1').waitFor();
  await settle(a1,rows('Obsolete A',4));await h(after?'Current A 1':'Obsolete A 1').waitFor();
  await settle(b,rows('Old B',0));await h(after?'Current A 1':'暂无帖子').waitFor();
  assert.equal(await main.getByText('共 13 条',{exact:true}).count(),after?2:0);
  assert.equal(await btn('下一页').count(),after?1:0);
  // Obsolete success while the new category is still loading. Latest success is genuinely empty.
  const old=await category('学习讨论'),newer=await category('作业求助');
  await settle(old,rows('Obsolete midflight',13));
  if(after){assert.equal(await h('Obsolete midflight 1').count(),0);await main.getByText('加载中...',{exact:true}).waitFor()}
  else await h('Obsolete midflight 1').waitFor();
  await settle(newer,rows('No matches',0));await h('暂无帖子').waitFor();assert.equal(await alert.count(),0);
  // Failure on page 2, followed by exact retry despite editing (not submitting) the search text.
  const ready=await category('学习讨论');await settle(ready,rows('Page one',13));await h('Page one 1').waitFor();
  const pg=await start(()=>btn('下一页').press('Enter'),{page:'2',category:'学习讨论'});
  await settle(pg,'Synthetic page 2 unavailable',503);
  if(after){
   await alert.getByText('Synthetic page 2 unavailable',{exact:true}).waitFor();
   assert.equal(await h('Page one 1').count(),0);assert.equal(await h('暂无帖子').count(),0);
   assert.equal(await main.getByText('共 13 条',{exact:true}).count(),0);
   await main.getByPlaceholder('搜索帖子...').fill('draft only');
   const retry=await start(()=>alert.getByRole('button',{name:'重试'}).click(),{page:'2',category:'学习讨论'});
   const data=rows('Page two',3);data.total=13;
   await settle(retry,data);await h('Page two 1').waitFor();assert.equal(await btn('下一页').isDisabled(),true);
  }else{await h('Page one 1').waitFor();assert.equal(await alert.count(),0);await main.getByPlaceholder('搜索帖子...').fill('draft only')}
  // A stale failure must not replace a successful current result or create a visible error state.
  const catWithDraft=name=>start(()=>btn(name).press('Enter'),{category:name,keyword:'draft only'});
  const stale=await catWithDraft('作业求助');
  const cur=await catWithDraft('学习讨论');
  await settle(cur,rows('Final',1));await h('Final 1').waitFor();await settle(stale,'Obsolete read failed',503);
  await h('Final 1').waitFor();assert.equal(await alert.count(),0);if(after)assert.equal(await page.getByText('Obsolete read failed',{exact:true}).count(),0);
  // Optional control: capture one synthetic action in the browser; nothing reaches a backend.
  if(process.argv.includes('--mutation-control')){
   const button=main.getByRole('button',{name:'0',exact:true}).first();
   const req=page.waitForRequest(r=>r.method()==='POST' && new URL(r.url()).pathname===list+'/1/like');
   await Promise.all([req,button.click()]); await h('Final 1').waitFor({state:'detached'});
   await main.getByText('加载中...',{exact:true}).waitFor();assert.ok(syntheticLike);
   await settle(syntheticLike,{liked:true}); await h('Final 1').waitFor(); await main.getByRole('button',{name:'1',exact:true}).waitFor();
  }
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
  console.log('PASS',mode,role,JSON.stringify({listReads:reads.length,matchedQueries:reads,interceptedLike:!!syntheticLike,errors,writes}));
 }finally{await page.close()}
}
(async()=>{
 const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default;
 const browser=await chromium.launch({executablePath:exe||await bin.executablePath(),args:bin?.args,headless:true});
 try{for(const r of process.argv.includes('--smoke')?['STUDENT']:['STUDENT','TEACHER','ADMIN'])await run(browser,r)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
