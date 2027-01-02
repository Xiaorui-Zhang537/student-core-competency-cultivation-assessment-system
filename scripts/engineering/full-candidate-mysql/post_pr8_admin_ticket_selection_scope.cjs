// Admin tools normal synthetic support queue and two scoped mocked mutations. No other writes/external.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),after=process.argv[3]==='after',origin='http://127.0.0.1:39036',listPath='/api/admin/help/tickets'
const ticket=(id,status='open')=>({id,title:'Fixture ticket '+id,status,username:'Friend '+id,channel:'support',priority:'normal',ticketType:'technical'})
const detail=(id,status='open')=>({ticket:ticket(id,status),messages:[{id:id*10,ticketId:id,senderSide:'user',content:'Discussion '+id}]})
const wait=async fn=>{for(let i=0;i<1800;i++){if(await fn())return;await new Promise(r=>setTimeout(r,10))}throw Error('timeout')}
async function run(b,kind){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}})
 const lists=[],details=[],pending=[],writes=[],external=[],errors=[]
 let holdList=false,bookedWrite=null,holdFirst=kind==='race',failB=kind==='failure',sameReplied=false,sameStatus=false
 try{
  p.setDefaultTimeout(18000)
  await p.addInitScript(()=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}
   window.ticketDone=0;const open=XMLHttpRequest.prototype.open
   XMLHttpRequest.prototype.open=function(method,url,...args){if(String(url).includes('/admin/help/tickets'))this.addEventListener('loadend',()=>window.ticketDone++,{once:true});return open.call(this,method,url,...args)}
  })
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname,m=r.request().method(),ok=data=>r.fulfill({json:{code:200,data}})
   if(u.origin!==origin){external.push(k);return r.abort()}
   if(m!=='GET'){
    if(['reply','reply-same'].includes(kind)&&m==='POST'&&k===listPath+'/31/reply'||['status','status-same'].includes(kind)&&m==='PUT'&&k===listPath+'/31/status'){
      writes.push([m,k,r.request().postDataJSON()]);bookedWrite=r;return
    }
    writes.push([m,k]);return r.abort()
   }
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k===listPath){const q=u.searchParams.get('q');lists.push(q);if(holdList){pending.push({r,q});return}return ok({items:[ticket(31),ticket(32)],total:2})}
   if(k.startsWith(listPath+'/')){const id=Number(k.split('/').at(-1));details.push(id);if(id===31&&holdFirst){holdFirst=false;pending.push({r,id});return}if(id===32&&failB){failB=false;return r.fulfill({status:503,json:{message:'Synthetic detail failed'}})}return ok(id===31&&sameStatus?detail(id,'in_progress'):id===31&&sameReplied?{...detail(id),messages:[...detail(id).messages,{id:999,ticketId:31,senderSide:'admin',content:'Reply A'}]}:detail(id))}
   if(k==='/api/help/categories'||k==='/api/admin/help/articles')return ok([])
   if(k.includes('unread'))return ok(0)
   return ok([])
  })
  const main=p.getByRole('main'),discussion=id=>main.getByText('Discussion '+id,{exact:true}),input=main.getByPlaceholder('Enter your reply')
  const pick=id=>main.getByRole('button').filter({hasText:'Fixture ticket '+id}).first().click()
  const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const finish=async(r,data)=>{const n=await p.evaluate(()=>window.ticketDone)+1;await r.fulfill({json:{code:200,data}});await p.waitForFunction(n=>window.ticketDone>=n,n);await settle()}
  await p.goto(origin+'/admin/tools',{waitUntil:'domcontentloaded'})
  if(kind==='race'){
   await wait(()=>pending[0]?.id===31);await pick(32);await discussion(32).waitFor()
   await finish(pending[0].r,detail(31));await discussion(after?32:31).waitFor()
   assert.equal(await discussion(after?31:32).count(),0)
  }else{
   await discussion(31).waitFor()
   if(kind==='failure'){
    await pick(32);await wait(()=>details.includes(32));await p.waitForLoadState('networkidle')
    if(after){await main.getByRole('alert').getByText('Synthetic detail failed').waitFor();assert.equal(await discussion(31).count(),0);assert.equal(await input.count(),0);await main.getByRole('alert').getByRole('button',{name:'Retry'}).click()}
    else{await discussion(31).waitFor();assert.equal(await input.count(),1);await pick(32)}
    await discussion(32).waitFor()
   }else if(kind==='draft'){
    await input.fill('Draft A');await pick(32);await discussion(32).waitFor();assert.equal(await input.inputValue(),after?'':'Draft A')
    await input.fill('Draft B');await pick(31);await discussion(31).waitFor();assert.equal(await input.inputValue(),after?'Draft A':'Draft B')
   }else if(kind==='reply'){
    await input.fill('Reply A');await main.getByRole('button',{name:'Send reply',exact:true}).click();await wait(()=>bookedWrite)
    await pick(32);await discussion(32).waitFor();await input.fill('Draft B')
    await finish(bookedWrite,detail(31));await p.waitForLoadState('networkidle');await discussion(32).waitFor()
    assert.equal(await input.inputValue(),after?'Draft B':'')
    assert.deepEqual(writes,[['POST',listPath+'/31/reply',{content:'Reply A'}]])
    assert.equal(lists.length,after?1:2);assert.equal(details.filter(x=>x===32).length,after?1:2)
   }else if(kind==='reply-same'){
    await input.fill('Reply A');await main.getByRole('button',{name:'Send reply',exact:true}).click();await wait(()=>bookedWrite)
    sameReplied=true;await finish(bookedWrite,{...detail(31),messages:[...detail(31).messages,{id:999,ticketId:31,senderSide:'admin',content:'Reply A'}]})
    await p.waitForLoadState('networkidle');await main.getByText('Reply A',{exact:true}).waitFor();await discussion(31).waitFor();assert.equal(await input.inputValue(),'')
    assert.deepEqual(writes,[['POST',listPath+'/31/reply',{content:'Reply A'}]]);assert.equal(lists.length,2);assert.equal(details.filter(x=>x===31).length,2)
   }else if(kind==='status'||kind==='status-same'){
    await main.locator('button.ui-pill--select').filter({hasText:/^Open$/}).click()
    await p.locator('.ui-popover-menu').getByRole('button',{name:'In progress',exact:true}).click()
    await wait(()=>bookedWrite)
    if(kind==='status'){await pick(32);await discussion(32).waitFor()}
    else sameStatus=true
    await finish(bookedWrite,ticket(31,'in_progress'));await p.waitForLoadState('networkidle')
    assert.deepEqual(writes,[['PUT',listPath+'/31/status',{status:'in_progress'}]])
    if(kind==='status'){await discussion(32).waitFor();assert.equal(lists.length,after?1:2);assert.equal(details.filter(x=>x===32).length,after?1:2)}
    else{await discussion(31).waitFor();await main.locator('button.ui-pill--select').filter({hasText:/^In progress$/}).waitFor();assert.equal(lists.length,2);assert.equal(details.filter(x=>x===31).length,2)}
   }else if(kind==='list'){
    holdList=true;const q=main.getByPlaceholder('Search title, account, or content')
    await q.fill('A');await wait(()=>pending[0]?.q==='A');await q.fill('B');await wait(()=>pending[1]?.q==='B')
    await finish(pending[1].r,{items:[ticket(32)],total:1});await discussion(32).waitFor()
    await finish(pending[0].r,{items:[ticket(31)],total:1});if(!after)await discussion(31).waitFor();else await discussion(32).waitFor()
    assert.equal(await main.getByRole('button').filter({hasText:'Fixture ticket '+(after?31:32)}).count(),0)
   }else if(kind==='manual'){
    holdList=true;await main.getByRole('button',{name:'Refresh queue',exact:true}).click();await wait(()=>pending[0]);await pick(32);await discussion(32).waitFor()
    await finish(pending[0].r,{items:[ticket(31),ticket(32)],total:2});await discussion(after?32:31).waitFor()
   }
  }
  if(!['reply','status','reply-same','status-same'].includes(kind))assert.deepEqual(writes,[])
  assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  console.log(after?'after':'before',kind,JSON.stringify({lists,details,writes,errors}))
 }catch(e){console.log('DEBUG',kind,lists,details,writes,await p.locator('body').innerText());throw e}finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});try{for(const s of process.argv.slice(4).length?process.argv.slice(4):['race','failure','draft','reply','status','list','manual','reply-same','status-same'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
