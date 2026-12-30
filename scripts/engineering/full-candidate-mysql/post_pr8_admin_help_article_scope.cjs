// Synthetic admin help tools normal route. All requests are intercepted; no writes or real external calls.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),after=process.argv[3]==='after',origin='http://127.0.0.1:39035'
const endpoint='/api/admin/help/articles'
const row=(title,id=1)=>({id,title,categoryId:5,published:true,slug:'fixture-'+id,contentMd:'fixture'})
const wait=async fn=>{for(let i=0;i<1500;i++){if(await fn())return;await new Promise(r=>setTimeout(r,10))}throw Error('timeout')}
async function run(b,kind){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}})
 const reads=[],pending=[],writes=[],external=[],errors=[];let hold=false,ticketHold=null
 try{
  p.setDefaultTimeout(18000)
  await p.addInitScript(()=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}
   window.articleDone=0;const open=XMLHttpRequest.prototype.open
   XMLHttpRequest.prototype.open=function(method,url,...args){if(String(url).includes('/admin/help/articles'))this.addEventListener('loadend',()=>window.articleDone++,{once:true});return open.call(this,method,url,...args)}
   window.holdDebounce=false
   const set=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window),timers=new Map();let id=-1
   window.setTimeout=(fn,ms,...args)=>{if(ms!==220||!window.holdDebounce)return set(fn,ms,...args);const k=id--;timers.set(k,()=>fn(...args));return k}
   window.clearTimeout=k=>{if(!timers.delete(k))clear(k)}
   window.flushDebounce=()=>{const f=[...timers.values()];timers.clear();f.forEach(x=>x());return f.length}
  })
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname
   if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
   if(u.origin!==origin){external.push(k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   reads.push(k+u.search);const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/help/categories')return ok([{id:5,name:'Fixture category'}])
   if(k===endpoint){if(hold){pending.push({r,q:u.searchParams.get('q')});return}return ok([row('Seed article')])}
   if(k.includes('/tickets')){if(kind==='independent'&&!ticketHold){ticketHold=r;return}return ok({items:[],total:0,page:1,size:20,totalPages:0})}
   if(k.includes('unread'))return ok(0)
   return ok([])
  })
  const main=p.getByRole('main'),text=s=>main.getByText(s,{exact:true}),input=main.getByPlaceholder('Search title, slug, or content'),refresh=main.getByRole('button',{name:'Refresh articles',exact:true})
  const finish=async(i,data,fail=false)=>{const n=await p.evaluate(()=>window.articleDone)+1;await pending[i].r.fulfill(fail?{status:503,json:{message:'Synthetic read failed'}}:{json:{code:200,data}});await p.waitForFunction(n=>window.articleDone>=n,n);await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))}
  const req=async(i,q)=>{await wait(()=>pending[i]);assert.equal(pending[i].q,q)}
  const count=()=>reads.filter(k=>k.startsWith(endpoint)).length
  await p.goto(origin+'/admin/tools',{waitUntil:'domcontentloaded'})
  if(kind==='independent'){
   await wait(()=>ticketHold);if(after)await text('Seed article').waitFor();else assert.equal(count(),0)
   await ticketHold.fulfill({json:{code:200,data:{items:[],total:0,page:1,size:20,totalPages:0}}});await text('Seed article').waitFor();assert.equal(count(),1)
  }else{
   await text('Seed article').waitFor();hold=true
   if(kind==='race'||kind==='gap'){
    await input.fill('A');await req(0,'A')
    if(kind==='gap')await p.evaluate(()=>window.holdDebounce=true)
    await input.fill('B')
    if(kind==='gap'){
      await finish(0,[row('Old A')]);if(after)assert.equal(await text('Old A').count(),0);else await text('Old A').waitFor()
      assert.equal(await p.evaluate(()=>window.flushDebounce()),1)
      await req(1,'B');await finish(1,[row('New B')]);await text('New B').waitFor()
    }else{
      await req(1,'B');await finish(1,[row('New B')]);await text('New B').waitFor()
      await finish(0,[row('Old A')]);await text(after?'New B':'Old A').waitFor()
    }
   }else if(kind==='retry'){
    await input.fill('X');await req(0,'X');await finish(0,null,true)
    if(after){await main.getByRole('alert').getByText('Synthetic read failed').waitFor();assert.equal(await text('No help articles yet').count(),0);await main.getByRole('alert').getByRole('button',{name:'Retry'}).click()}
    else{await text('Seed article').waitFor();await refresh.click()}
    await req(1,'X');await finish(1,[]);await text('No help articles yet').waitFor();assert.equal(count(),3)
   }else if(kind==='malformed'){
    await input.fill('Bad');await req(0,'Bad');await finish(0,{items:[]})
    if(after){await main.getByRole('alert').getByRole('button',{name:'Retry'}).waitFor();assert.equal(await text('No help articles yet').count(),0);await main.getByRole('alert').getByRole('button',{name:'Retry'}).click();await req(1,'Bad');await finish(1,[row('Recovered')]);await text('Recovered').waitFor()}
    else assert.equal(await text('Seed article').count(),0)
   }else if(kind==='refresh'){
    await p.evaluate(()=>window.holdDebounce=true);await input.fill('B')
    await refresh.evaluate(el=>el.click())
    if(!after)await req(0,'B')
    const jobs=await p.evaluate(()=>window.flushDebounce())
    if(after){await req(0,'B');await finish(0,[row('New B')]);assert.equal(count(),2);assert([0,1].includes(jobs))}
    else{assert.equal(jobs,1);await req(1,'B');await finish(0,[row('New B')]);await finish(1,[row('New B')]);assert.equal(count(),3)}
    await text('New B').waitFor()
   }else if(kind==='leave'){
    await p.evaluate(()=>window.holdDebounce=true);await input.fill('Leave');await p.getByRole('button',{name:'Courses',exact:true}).click();await p.waitForURL('**/admin/courses')
    const flushed=await p.evaluate(()=>window.flushDebounce())
    if(after){assert.equal(flushed,0);assert.equal(count(),1)}
    else{assert.equal(flushed,1);await req(0,'Leave');await finish(0,[row('Old page')])}
   }
  }
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[])
  console.log(after?'after':'before',kind,JSON.stringify({articleReads:count(),queries:pending.map(x=>x.q),writes,errors}))
 }catch(e){console.log('DEBUG',kind,reads,await p.locator('body').innerText());throw e}finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});try{for(const s of process.argv.slice(4).length?process.argv.slice(4):['independent','race','gap','retry','malformed','refresh','leave'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
