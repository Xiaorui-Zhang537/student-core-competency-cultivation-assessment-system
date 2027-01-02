// Normal mounted route, synthetic fixture only. No real login or remote API.
const assert=require('node:assert/strict'), path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [distArg,mode]=process.argv.slice(2),after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39838',dist=path.resolve(distArg)
const post={id:71,title:'Recovery fixture',content:'Sample',category:'学习讨论',authorId:19}
const ok=(r,data)=>r.fulfill({json:{code:200,data}})
const row=(id,postId=71)=>({id,postId,content:'Row '+id,authorId:7,createdAt:'2026-01-01T00:00:00Z'})
async function run(browser,kind){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1360,height:900}})
 p.setDefaultTimeout(16000)
 const main=p.locator('main'),area=origin+'/teacher/community',heading=name=>main.getByRole('heading',{name,exact:true}),button=name=>main.getByRole('button',{name,exact:true})
 const calls=[],held=[],errors=[],outside=[],writes=[]
 const wait=async(f,label)=>{const until=Date.now()+16000;while(!await f()){assert(Date.now()<until,label);await new Promise(r=>setTimeout(r,25))}}
 const rows=()=>main.locator('p.whitespace-pre-line').allTextContents()
 const take=async(order,page)=>{await wait(()=>held.some(x=>x.order===order&&x.page===page),'read '+order+':'+page);return held.splice(held.findIndex(x=>x.order===order&&x.page===page),1)[0].r}
 const settle=async(r,data)=>{const done=p.waitForResponse(x=>x.request()===r.request());if(data===null)await r.fulfill({status:503,json:{message:'Fixture obsolete comment read'}});else await ok(r,data);await(await done).finished();await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))}
 const list=heading(post.title),notice=main.getByText('Could not load comments.',{exact:true}),retry=button('Retry'),more=button('Load more')
 try{
 await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
 p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',w=>w.close())
 await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname,m=r.request().method()
   if(u.origin!==origin||m!=='GET'){outside.push([m,k]);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
   if(k==='/api/users/profile')return ok(r,{id:7,role:'TEACHER',username:'Fixture'})
   if(k==='/api/community/posts/71')return ok(r,post)
   if(k==='/api/community/posts')return ok(r,{items:[post],total:1})
   if(k==='/api/community/posts/71/comments'){
     if(u.searchParams.has('parentId'))return ok(r,{items:[],total:0})
     const order=u.searchParams.get('orderBy'),page=Number(u.searchParams.get('page'));calls.push(order+':'+page);held.push({order,page,r});return
   }
   if(k==='/api/community/stats')return ok(r,{totalPosts:1,totalUsers:1,totalComments:1,activeUsersToday:1})
   return ok(r,/unread.*count/.test(k)?0:[])
 })
 await p.goto(area,{waitUntil:'domcontentloaded'});await list.first().click()
 await settle(await take('time',1),{items:[row(1)],total:41});await heading('41 Comments').waitFor()
 if(kind==='leave-success'||kind==='leave-failure'){
   await more.click();const old=await take('time',2)
   await p.goBack({waitUntil:'commit'});await p.waitForURL(area)
   if(after)await list.waitFor()
   // Baseline may show global loading until release: record without imposing timing assumptions.
   const visibleBefore=await list.isVisible()
   await settle(old,kind==='leave-failure'?null:{items:[row(2)],total:41})
   await list.waitFor()
   if(after){assert(visibleBefore);assert.equal(await p.getByText('Fixture obsolete comment read',{exact:true}).count(),0)}
   if(!after&&kind==='leave-failure')await p.getByText('Fixture obsolete comment read',{exact:true}).waitFor()
   assert.deepEqual(calls,['time:1','time:2'])
   console.log('PASS',mode,kind,'listBeforeRelease',visibleBefore,'toast',await p.getByText('Fixture obsolete comment read',{exact:true}).count())
 } else if(kind==='stale-sort'){
   await more.click();const old=await take('time',2)
   await button('By Hot').click();await settle(await take('hot',1),{items:[row(3)],total:1});await heading('1 Comments').waitFor()
   await settle(old,null);assert.deepEqual(await rows(),['Row 3']);assert.equal(await retry.count(),0)
   if(after)assert.equal(await p.getByText('Fixture obsolete comment read',{exact:true}).count(),0)
   else await p.getByText('Fixture obsolete comment read',{exact:true}).waitFor()
   assert.deepEqual(calls,['time:1','time:2','hot:1'])
   console.log('PASS',mode,kind,'toast',await p.getByText('Fixture obsolete comment read',{exact:true}).count())
 } else {
   await button('By Hot').click()
   const payload=kind==='missing-items'?{total:0}:kind==='wrong-post'?{items:[row(2,72)],total:1}:kind==='invalid-total'?{items:[row(2)],total:-1}:{items:[],total:0}
   await settle(await take('hot',1),payload)
   if(kind==='empty'){await heading('0 Comments').waitFor();assert.deepEqual(await rows(),[]);assert.equal(await retry.count(),0)}
   else if(after){
     await notice.waitFor();await heading('41 Comments').waitFor();assert.deepEqual(await rows(),['Row 1']);assert.equal(await more.count(),0)
     await retry.click();await settle(await take('hot',1),{items:[row(3)],total:1});await heading('1 Comments').waitFor();assert.deepEqual(await rows(),['Row 3']);assert.equal(await notice.count(),0)
   }else{
     await heading((kind==='missing-items'?0:kind==='invalid-total'?-1:1)+' Comments').waitFor();assert.deepEqual(await rows(),kind==='missing-items'?[]:['Row 2']);assert.equal(await retry.count(),0)
   }
   assert.deepEqual(calls,after&&kind!=='empty'?['time:1','hot:1','hot:1']:['time:1','hot:1'])
   console.log('PASS',mode,kind,JSON.stringify({calls,rows:await rows()}))
 }
 assert.deepEqual(outside,[]);assert.deepEqual(held,[]);assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{for(const kind of ['leave-success','leave-failure','stale-sort','missing-items','wrong-post','invalid-total','empty'])await run(b,kind)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
