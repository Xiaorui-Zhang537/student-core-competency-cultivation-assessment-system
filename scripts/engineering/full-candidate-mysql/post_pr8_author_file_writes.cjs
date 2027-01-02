// Synthetic browser requests only. The ordinary list editor is the public author entry point.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),after=process.argv[3]==='after',origin='http://127.0.0.1:39723',list='/api/community/posts'
const ok=data=>({json:{code:200,data}}), fail={status:503,json:{message:'Fixture rejected'}}
const first=[{id:17,originalName:'First.pdf'},{id:18,originalName:'Keep.pdf'}], keep=first.slice(1)
const wait=async(cond,msg)=>{let stop=Date.now()+12000;while(!await cond()){assert(Date.now()<stop,msg);await new Promise(r=>setTimeout(r,20))}}
async function run(browser,kind){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1080}});p.setDefaultTimeout(12000)
 const main=p.locator('main'),form=p.locator('#editPostForm'),held=[],del=[],writes=[],errors=[],outside=[],ids=[]
 const retry=form.getByRole('button',{name:'Retry',exact:true}), remove=form.getByRole('button',{name:'Delete',exact:true})
 const post=id=>({id,title:'Post '+id,authorId:23,content:'Body '+id,allowComments:true,category:'学习讨论',tags:[]})
 let listReads=0
 try {
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','synthetic');window.EventSource=class{addEventListener(){} close(){}}})
  await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
   if(u.origin!==origin){outside.push(req.url());return r.abort()}
   if(m==='DELETE'&&k==='/api/files/17'){del.push(r);return}
   if((m==='PUT'&&k===list+'/7')||(m==='POST'&&k===list)){writes.push(r);return}
   if(m!=='GET'){outside.push(m+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
   if(k==='/api/users/profile')return r.fulfill(ok({id:23,role:'STUDENT',username:'Owner'}))
   if(k===list){++listReads;return r.fulfill(ok({items:[post(7),post(8)],total:2}))}
   if(k===list+'/8')return r.fulfill(ok(post(8)))
   if(k==='/api/files/related'&&kind.startsWith('leave-')&&u.searchParams.get('relatedId')==='8')return r.fulfill(ok([]))
   if(k==='/api/files/related'){ids.push(Number(u.searchParams.get('relatedId')));held.push(r);return}
   return r.fulfill(ok(k.endsWith('/stats')?{}:k.endsWith('/comments')?{items:[],total:0}:k.includes('unread-count')?0:[]))
  })
  await p.goto(origin+'/student/community',{waitUntil:'domcontentloaded'})
  const heading=main.getByRole('heading',{name:'Post 8',exact:true});await heading.waitFor()
  const leave=kind.startsWith('leave-')
  if(leave){await heading.click();await main.locator('.prose-readable').filter({hasText:'Body 8'}).waitFor();await p.goBack({waitUntil:'commit'});await heading.waitFor()}
  if(kind==='leave-create'){
   await main.getByRole('button',{name:'New Post',exact:true}).click()
   const editor=p.locator('#createPostForm');await editor.getByPlaceholder('Title').fill('My post');await editor.locator('textarea').fill('My body');await p.getByRole('button',{name:'Publish',exact:true}).press('Enter')
  }else{
   await main.getByRole('button',{name:'Edit',exact:true}).first().click();await wait(()=>held.length===1,'first read');await held[0].fulfill(ok(first));await form.getByText('First.pdf',{exact:true}).waitFor()
   if(kind==='leave-edit')await p.getByRole('button',{name:'Save',exact:true}).press('Enter')
  }
  if(leave){
   await wait(()=>writes.length===1,'one pending write');const n=listReads
   await p.goForward({waitUntil:'commit'});await main.locator('.prose-readable').filter({hasText:'Body 8'}).waitFor()
   await writes[0].fulfill(fail)
   const err=p.getByText('Fixture rejected',{exact:true})
   if(after){await p.waitForTimeout(300);assert.equal(await err.count(),0);assert.equal(listReads,n)}
   else await err.first().waitFor()
   assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);console.log('PASS',kind,after?'after':'before');return
  }
  const start=kind==='double'?2:1
  await remove.first().evaluate((b,n)=>{for(let i=0;i<n;i++)b.click()},start);await wait(()=>del.length===(after?1:start),'DELETE count')
  if(kind==='abandoned'){
   await p.getByRole('button',{name:'Cancel',exact:true}).click();await main.getByRole('button',{name:'Edit',exact:true}).nth(1).click()
   await wait(()=>held.length===2,'next editor');await held[1].fulfill(ok([{id:22,originalName:'Other.pdf'}]));await form.getByText('Other.pdf').waitFor()
   await del[0].fulfill(fail);if(after){await p.waitForTimeout(250);assert.equal(await retry.count(),0);assert.deepEqual(errors,[])}else{await p.waitForTimeout(250);assert(await form.getByText('Other.pdf').isVisible());assert.equal(await retry.count(),0)}
   assert.deepEqual(ids,[7,8])
  }else if(['refused','malformed'].includes(kind)){
   await del[0].fulfill(kind==='refused'?fail:ok({unexpected:true}))
   if(after){
    await retry.waitFor();assert.equal(await remove.first().isDisabled(),true);assert(await form.getByText('First.pdf').isVisible())
    await retry.press('Enter');await wait(()=>held.length===2,'read-only retry');await held[1].fulfill(ok(first));await wait(async()=>!await remove.first().isDisabled(),'known list')
   }else if(kind==='refused'){await p.waitForTimeout(250);assert(await form.getByText('First.pdf').isVisible());assert.equal(await retry.count(),0);assert(!await remove.first().isDisabled());assert.deepEqual(ids,[7])}
   else{await wait(()=>held.length===2,'false confirmation reread');await held[1].fulfill(ok(first))}
   assert.equal(del.length,1)
  }else{
   for(const r of del)await r.fulfill({json:{code:200,message:'OK'}})
   await wait(()=>held.length===1+del.length,'reread')
   if(kind==='double'){for(const r of held.slice(1))await r.fulfill(ok(keep));await form.getByText('Keep.pdf').waitFor();assert.equal(await form.getByText('First.pdf').count(),0)}
   else {
    await held[1].fulfill(kind==='read'?fail:ok(first))
    if(after){
     await retry.waitFor();assert.equal(await form.getByText('First.pdf').count(),0);assert(await form.getByText('Keep.pdf').isVisible());assert(await remove.isDisabled())
     await retry.press('Enter');await wait(()=>held.length===3,'retry GET');await held[2].fulfill(ok(keep));await wait(async()=>!await remove.isDisabled(),'enabled on confirmation');assert.equal(await form.getByText('First.pdf').count(),0)
    }else if(kind==='read'){await (form.getByRole('button',{name:'Retry'})).waitFor();assert.equal(await form.getByText('Keep.pdf').count(),0)}
    else await form.getByText('First.pdf').waitFor()
    assert.equal(del.length,1)
   }
  }
  if(after)assert.deepEqual(errors,[])
  assert.deepEqual(writes,[]);assert.deepEqual(outside,[]);console.log('PASS',kind,after?'after':'before','DELETE',del.length,'related GET',ids)
 }catch(e){console.error({kind,after,ids,del:del.length,writes:writes.length,errors,outside});throw e}finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{for(const k of (process.env.FOLLOW_CASES||'double,refused,malformed,read,stale,abandoned,leave-create,leave-edit').split(','))await run(b,k)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
