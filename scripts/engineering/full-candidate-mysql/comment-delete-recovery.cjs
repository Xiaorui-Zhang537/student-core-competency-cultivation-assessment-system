// Verify own-comment deletion through the compiled community view. All requests are intercepted.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [dir,mode]=process.argv.slice(2),after=mode==='after',dist=path.resolve(dir)
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39836',top='/api/community/posts/71/comments'
const ok=(r,data)=>r.fulfill({json:{code:200,data}})
const until=async(f,msg)=>{const end=Date.now()+10000;while(!await f()){assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,25))}}
async function test(browser,kind,nested){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});p.setDefaultTimeout(10000)
 const main=p.locator('main'),post={id:71,title:'Synthetic discussion',content:'Post body',category:'学习讨论',authorId:22}
 const obj=(id,content)=>({id,content,authorId:7,createdAt:'2026-01-01T00:00:00Z'})
 const parent=obj(8,'Parent fixture'),child=obj(9,'Nested fixture'),sibling=obj(12,'Unchanged fixture')
 const target=nested?child:parent,endpoint='/api/community/comments/'+target.id
 const row=()=>main.getByText(target.content,{exact:true}), toast=p.getByText('The comment has been deleted.',{exact:true})
 const role=nested?'STUDENT':'TEACHER',area=nested?'/student/community':'/teacher/community'
 const calls=[],reads=[],held=[],outside=[],errors=[];let deleted=false,accept=false,dialogs=0,refresh=null
 try{
  await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>{dialogs++;assert.equal(d.message(),'Delete this comment?');return accept?d.accept():d.dismiss()})
  await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname,method=r.request().method()
   if(u.origin===origin&&k===endpoint&&method==='DELETE'){calls.push(k);held.push(r);return}
   if(u.origin!==origin||method!=='GET'){outside.push(method+' '+u.origin+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
   if(k==='/api/users/profile')return ok(r,{id:7,role,username:'Fixture'})
   if(k==='/api/community/posts/71')return ok(r,post)
   if(k==='/api/community/posts')return ok(r,{items:[post],total:1})
   if(k===top){
    const pid=u.searchParams.get('parentId');reads.push(pid||(u.search?'top':'default'))
    if(deleted&&!u.search&&kind==='read-failure')return r.fulfill({status:503,json:{message:'Fixture refresh failed'}})
    if(deleted&&!u.search&&kind==='stale'){refresh=r;return}
    const items=pid ? (pid==='8'&&nested&&!deleted?[child]:[]) : (deleted&&!nested?[sibling]:[parent,sibling])
    return ok(r,{items,total:items.length})
   }
   return ok(r,k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[])
  })
  const enter=async()=>{await main.locator('[role=button] h3').filter({hasText:post.title}).first().click();await row().waitFor();await until(()=>reads.includes(String(target.id)),'initial replies')}
  await p.goto(origin+area,{waitUntil:'domcontentloaded'});await enter()
  const menu=async()=>{await row().locator('../..').getByRole('button',{name:'More',exact:true}).first().click();return main.getByRole('button',{name:'Delete',exact:true}).last()}
  const click=async()=>{await(await menu()).click()}
  await click();assert.equal(dialogs,1);assert.equal(calls.length,0);assert(await row().isVisible());accept=true
  await click();await until(()=>held.length===1,'delete received')
  if(kind==='http'||kind==='business'){
   const n=reads.length
   await held.shift().fulfill(kind==='http'?{status:503,json:{message:'Fixture rejected'}}:{json:{code:1001,data:null,message:'Fixture rejected'}})
   await p.getByText('Fixture rejected',{exact:true}).first().waitFor()
   if(after){assert.equal(await toast.count(),0);assert(await row().isVisible());assert.equal(reads.length,n)}
   else {await toast.first().waitFor();await row().waitFor({state:'detached'});await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area);await enter()}
   await click();await until(()=>held.length===1,'explicit retry received')
  }else if(kind==='busy'){
   const again=await menu()
   if(after)assert(await again.isDisabled())
   else{await again.click();await until(()=>held.length===2,'duplicate delete received')}
  }else if(kind==='leave'){
   await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area)
  }
  deleted=true
  const delivered=p.waitForResponse(res=>res.url()===origin+endpoint&&res.request().method()==='DELETE')
  for(const r of held.splice(0))await r.fulfill({json:kind==='business'?{code:200,data:null}:{code:200,message:'Success'}})
  await(await delivered).finished()
  if(kind==='stale'){
   await until(()=>refresh,'held count read')
   await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area)
   await main.locator('[role=button] h3').filter({hasText:post.title}).first().click()
   await main.getByText(sibling.content,{exact:true}).waitFor()
   const complete=p.waitForResponse(res=>res.url()===origin+top)
   await ok(refresh,{items:[],total:31});await(await complete).finished()
   if(!after)await main.getByRole('heading',{name:'31 Comments',exact:true}).waitFor()
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
   assert.equal(await main.getByRole('heading',{name:after?'1 Comments':'31 Comments',exact:true}).count(),1)
   assert.equal(await toast.count(),after?0:1)
  }else if(kind==='leave'){
   if(!after)await toast.waitFor()
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
   assert.equal(await toast.count(),after?0:1);assert.equal(reads.filter(x=>x==='default').length,after?0:1)
  }else{
   await row().waitFor({state:'detached'});await toast.first().waitFor()
   assert(await main.getByText(sibling.content,{exact:true}).isVisible())
   if(nested)assert(await main.getByText(parent.content,{exact:true}).isVisible())
   if(kind==='read-failure')await p.getByText('Fixture refresh failed',{exact:true}).first().waitFor()
   if(kind==='business'&&after)assert.equal(reads.filter(x=>x==='default').length,1)
  }
  assert.equal(calls.length,['http','business'].includes(kind)?2:kind==='busy'&&!after?2:1)
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[])
  console.log('PASS own comment deletion',mode,role,kind,'intercepted DELETEs',calls.length,'reads',reads.join(','))
 }catch(e){console.error('scenario',kind, 'url',p.url(), 'errors',errors,'outside',outside,'reads',reads,'text',(await main.innerText({timeout:1000}).catch(()=>'' )).slice(-1200));throw e}finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 const core=[['http',false],['business',true]],extra=[['busy',false],['read-failure',true],['leave',true],['stale',false]]
 for(const [kind,nested] of process.argv.includes('--smoke')?core:[...core,...extra])await test(b,kind,nested)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
