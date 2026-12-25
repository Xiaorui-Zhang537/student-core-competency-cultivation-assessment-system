// Exercise the ordinary author action on the compiled community list. Every DELETE stays inside this browser.
const assert=require('node:assert/strict'), path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39837',list='/api/community/posts'
const wait=async(f,msg)=>{const end=Date.now()+10000;while(!await f()){assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,20))}}
async function scenario(browser,kind){
 const role=['business','tail','refill-failure'].includes(kind)?'STUDENT':'TEACHER',area='/'+role.toLowerCase()+'/community'
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});p.setDefaultTimeout(10000)
 const main=p.locator('main'),h=i=>main.getByRole('heading',{name:'Fixture '+i,exact:true}),row=i=>main.locator('[role=button]').filter({has:p.getByRole('heading',{name:'Fixture '+i,exact:true})})
 const paged=['tail','refill','refill-failure'].includes(kind), n=paged||['offpage','pending'].includes(kind)?11:kind==='only'?1:2, target=kind==='tail'?11:1
 const records=Array.from({length:n},(_,i)=>({id:i+1,title:'Fixture '+(i+1),authorId:i===1?8:7,content:'Post body',category:'学习讨论'}))
 let accepted=false, shown=0, deleted=false, failRefill=kind==='refill-failure',oldQuery=null
 const deletes=[],held=[],reads=[],outside=[],errors=[],success=p.getByText('The post has been deleted.',{exact:true})
 const btn=()=>row(target).getByRole('button',{name:'Delete',exact:true})
 const settle=async(r,obj)=>{const done=p.waitForResponse(v=>v.request()===r.request());await r.fulfill(obj);await(await done).finished()}
 const paint=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 try{
  p.on('pageerror',e=>errors.push(e.message))
  p.on('dialog',d=>{shown++;assert.equal(d.message(),'Delete this post?');return accepted?d.accept():d.dismiss()})
  await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',r=>{
   const u=new URL(r.request().url()),k=u.pathname,m=r.request().method()
   if(m==='DELETE'&&k===list+'/'+target&&u.origin===origin){deletes.push(k);held.push(r);return}
   if(m!=='GET'||u.origin!==origin){outside.push(m+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(file.startsWith(dist+path.sep));return r.fulfill({path:file})}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:7,role,username:'Fixture'})
   if(k===list){
    const q=Object.fromEntries(u.searchParams);reads.push(q)
    if(deleted&&failRefill){failRefill=false;return r.fulfill({status:503,json:{message:'Fixture list read failed'}})}
    const start=(Number(q.page||1)-1)*10,a=records.filter(o=>(!deleted||o.id!==target)&&(!q.keyword||q.keyword==='All matches'||o.title===q.keyword))
    if(q.keyword==='All matches')a.reverse() // Target is in this set but not on its first page.
    const data={items:a.slice(start,start+10),total:a.length}
    if(kind==='pending'&&q.keyword&&!oldQuery&&!deleted){oldQuery={r,data};return}
    return ok(data)
   }
   if(k===list+'/'+target||k===list+'/2')return ok(records[Number(k.split('/').at(-1))-1])
   return ok(k.endsWith('/stats')?{}:k.endsWith('/comments')?{items:[],total:0}:k.includes('unread-count')?0:[])
  })
  const body=main.locator('.prose-readable').filter({hasText:'Post body'})
  await p.goto(origin+area,{waitUntil:'domcontentloaded'});await h(1).waitFor()
  if(kind==='leave'){
   await h(2).click();await body.waitFor()
   await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area);await h(1).waitFor()
  }
  if(n>=2)assert.equal(await row(2).getByRole('button',{name:'Delete',exact:true}).count(),0)
  if(kind==='detail'){
   await h(target).click();await body.waitFor()
   assert.equal(await main.getByRole('button',{name:/^delete( post)?$/i}).count(),0)
   assert.equal(shown,0);assert.deepEqual(deletes,[]);console.log('PASS ordinary post detail has no own-delete action',mode);return
  }
  if(kind==='tail'){await main.getByRole('button',{name:'Next',exact:true}).click();await h(11).waitFor()}
  if(paged)await main.getByPlaceholder('Search posts...').fill('unsent draft')
  const pre=reads.length
  await btn().click();assert.equal(shown,1);assert.deepEqual(deletes,[]);assert(await h(target).isVisible());accepted=true
  if(kind==='busy')await btn().evaluate(el=>{el.click();el.click()})
  else await btn().click()
  await wait(()=>held.length===(kind==='busy'&&!after?2:1),'expected delete')
  if(['filtered','offpage','pending'].includes(kind)){
   const input=main.getByPlaceholder('Search posts...'), keyword=kind==='filtered'?'Fixture 2':'All matches'
   const changed=kind==='pending'?null:p.waitForResponse(r=>r.url().includes('/api/community/posts?')&&new URL(r.url()).searchParams.get('keyword')===keyword)
   await input.fill(keyword);await input.press('Enter')
   if(changed){await(await changed).finished();await paint()}else await wait(()=>!!oldQuery,'pending filter')
   await input.fill('unsent draft');deleted=true
   await settle(held.shift(),{json:{code:200,message:'Success'}});await success.first().waitFor()
   if(after)await wait(()=>reads.length===pre+2,'expected bounded authoritative read')
   if(oldQuery)await settle(oldQuery.r,{json:{code:200,data:oldQuery.data}})
   await h(2).waitFor();await main.getByText('Total '+(kind==='filtered'?1:(after?10:11)),{exact:true}).first().waitFor();await paint()
   assert.equal(reads.length,pre+(after?2:1));assert.equal(deletes.length,1)
   assert.equal(await input.inputValue(),'unsent draft');for(const q of reads.slice(pre))assert.deepEqual(q,{page:'1',size:'10',orderBy:'latest',keyword})
   console.log('PASS own deletion with changed query',mode,kind,'reads',reads.length,'old draft never submitted');return
  }
  if(kind==='leave'){
   await p.goForward({waitUntil:'commit'});await p.waitForURL(origin+area+'/post/2');await body.waitFor()
   await settle(held.shift(),{json:{code:200,message:'Success'}});await paint()
   if(after)assert.equal(await success.count(),0);else await success.first().waitFor()
   assert(await body.isVisible());assert.equal(reads.length,pre);assert.equal(deletes.length,1)
   console.log('PASS leaving list during own deletion',mode,'stale success toast',!after);return
  }
  if(['http','business'].includes(kind)){
   await settle(held.shift(),kind==='http'?{status:503,json:{message:'Fixture delete rejected'}}:{json:{code:1001,data:null,message:'Fixture delete rejected'}})
   await p.getByText('Fixture delete rejected',{exact:true}).first().waitFor()
   await h(target).waitFor();await paint()
   if(after)assert.equal(await success.count(),0);else await success.first().waitFor()
   assert.equal(reads.length,pre);await btn().click();await wait(()=>held.length===1,'manual retry')
  }
  deleted=true
  for(const r of held.splice(0))await settle(r,{json:kind==='business'?{code:200,data:null}:{code:200,message:'Success'}})
  await success.first().waitFor()
  if(kind==='business'&&!after)await h(target).waitFor();else await h(target).waitFor({state:'detached'})
  if(kind==='refill-failure'&&after){
   await main.getByText('Fixture list read failed',{exact:true}).waitFor()
   await main.getByRole('button',{name:'Retry',exact:true}).click()
  }
  await main.getByText('Total '+(after?n-1:n),{exact:true}).first().waitFor()
  if(paged&&after){
   await h(kind==='tail'?1:11).waitFor()
   const rereads=reads.slice(pre);assert.equal(rereads.length,kind==='refill-failure'?2:1)
   for(const q of rereads)assert.deepEqual(q,{page:'1',size:'10',orderBy:'latest'})
   assert.equal(await main.getByRole('button',{name:'Next',exact:true}).count(),0)
  }else assert.equal(reads.length,pre)
  if(!paged&&n>1)await h(2).waitFor()
  assert.equal(p.url(),origin+area)
  assert.equal(deletes.length,['http','business'].includes(kind)||kind==='busy'&&!after?2:1)
  console.log('PASS own post deletion',mode,role,kind,'intercepted DELETEs',deletes.length,'list GETs',reads.length)
 }finally{await p.close();assert.deepEqual(errors,[]);assert.deepEqual(outside,[])}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 for(const k of process.env.OWN_POST_CASES?process.env.OWN_POST_CASES.split(','):process.argv.includes('--smoke')?['http','business','tail','offpage','leave']:['http','business','tail','refill','refill-failure','busy','detail','leave','filtered','offpage','pending','only'])await scenario(b,k)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
