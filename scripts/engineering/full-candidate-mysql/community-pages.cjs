// node community-pages.cjs DIST before|after [--smoke]; synthetic, read-only.
const assert=require('node:assert/strict'), path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist=path.resolve(process.argv[2]), before=process.argv[3]==='before';
assert(['before','after'].includes(process.argv[3]));
const origin='http://127.0.0.1:39882', tag='lesson-topic';
const posts=Array.from({length:24},(_,i)=>({id:i+1,title:'Class post '+(i+1),content:'Lesson',category:i<12?'学习讨论':'作业求助',createdAt:'2026-10-01T12:00:00Z',authorId:17}));
// Same contract as the controller/mapper: tag lookup is separate from category/keyword search.
async function run(browser,role,smoke){
 const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1160,height:800},reducedMotion:'reduce'});
 const errors=[], writes=[], qs=[];
 p.on('pageerror',e=>errors.push(e.message));
 try{
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','synthetic');window.EventSource=class{addEventListener(){} close(){}}});
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()); if(u.origin!==origin)return r.abort();
   if(!u.pathname.startsWith('/api/')){
    const file=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html');
    if(!file.startsWith(dist+path.sep))return r.abort();return r.fulfill({path:file}).catch(()=>r.abort());
   }
   if(r.request().method()!=='GET'){writes.push(u.pathname);return r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}});
   if(u.pathname==='/api/users/profile')return ok({id:'12',role,username:'Synthetic'});
   if(u.pathname==='/api/community/posts'){
    const q=Object.fromEntries(u.searchParams);qs.push(q);
    const rows=q.tag?(q.tag===tag?posts:[]):posts.filter(x=>(!q.category||q.category===x.category)&&(!q.keyword||x.title.includes(q.keyword)));
    const offset=(+q.page-1)*+q.size;
    return ok({items:rows.slice(offset,offset+(+q.size)),total:rows.length,page:+q.page,size:+q.size});
   }
   if(u.pathname==='/api/community/hot-topics')return ok([{topic:tag,postCount:24}]);
   return ok(u.pathname.endsWith('/stats')?{}:u.pathname.includes('unread-count')?0:[]);
  });
  const heading=s=>p.getByRole('heading',{name:s,exact:true}).first().waitFor({timeout:10000});
  const click=s=>p.getByRole('button',{name:s,exact:true}).first().press('Enter',{timeout:10000});
  const get=async(fn,page,extra={})=>{
   const n=qs.length;
   const reply=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/community/posts',{timeout:10000});
   const [response]=await Promise.all([reply,fn()]); await response.finished();
   await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   assert.equal(qs.length,n+1);assert.deepEqual(qs.at(-1),{page:String(page),size:'10',orderBy:'latest',...extra});
  };
  await get(()=>p.goto(origin+({TEACHER:'/teacher/community',STUDENT:'/student/community',ADMIN:'/admin/moderation/center'}[role]),{waitUntil:'domcontentloaded'}),1);
  await heading('Class post 1');
  await get(()=>click('学习讨论'),1,{category:'学习讨论'});await heading('Class post 10');
  await get(()=>click('下一页'),2,{category:before?'study':'学习讨论'});await heading(before?'暂无帖子':'Class post 11');
  if(!before){await heading('Class post 12');assert.equal(await p.getByRole('button',{name:'下一页',exact:true}).isDisabled(),true);await get(()=>click('上一页'),1,{category:'学习讨论'});await heading('Class post 1')}
  if(!smoke){
   await get(()=>click('作业求助'),1,{category:'作业求助'});await heading('Class post 13');
   await get(()=>click('下一页'),2,{category:before?'help':'作业求助'});await heading(before?'暂无帖子':'Class post 23');
   await get(()=>click('全部帖子'),1);await heading('Class post 1');
   await get(()=>click('下一页'),2);await heading('Class post 11');
   const search=p.getByPlaceholder('搜索帖子...');await search.fill('Class post');
   await get(()=>click('全部帖子'),1,{keyword:'Class post'});await heading('Class post 1');
   await get(()=>click('下一页'),2,{keyword:'Class post'});await heading('Class post 11');
   await get(()=>p.getByText('#'+tag,{exact:true}).first().click(),1,{tag});await heading('Class post 1');
   await get(()=>click('下一页'),2,{tag});await heading('Class post 11');
  }
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);console.log('PASS',role,{calls:qs.length,studyPage2:qs[2],errors,writes});
 }finally{await p.close()}
}
(async()=>{
 const executable=process.env.CHROMIUM_EXECUTABLE;
 const bin=!executable && (await import(require.resolve('@sparticuz/chromium'))).default;
 const b=await chromium.launch(executable?{executablePath:executable,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true});
 try{for(const role of (process.argv.includes('--smoke')?['TEACHER']:['TEACHER','STUDENT','ADMIN']))await run(b,role,process.argv.includes('--smoke') || role!=='TEACHER')}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
