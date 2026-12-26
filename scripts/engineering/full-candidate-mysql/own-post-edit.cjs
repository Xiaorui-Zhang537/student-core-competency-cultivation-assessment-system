// Real compiled list editor; all HTTP, including every PUT, stays in the fixture.
const assert=require('node:assert/strict'), path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39838',list='/api/community/posts'
const wait=async(fn,msg)=>{const end=Date.now()+8000;while(!await fn()){assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,20))}}
async function scenario(browser,kind){
 const role=['business','wrong','busy'].includes(kind)?'TEACHER':'STUDENT'
 const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1080}})
 page.setDefaultTimeout(12000)
 const main=page.locator('main'),form=page.locator('#editPostForm'),title=form.locator('input').first(),body=form.locator('textarea')
 const save=page.getByRole('button',{name:'Save',exact:true}),success=page.getByText('The post has been updated.',{exact:true})
 const reads=[],writes=[],held=[],errors=[],outside=[],fileQueries=[]
 const area='/'+role.toLowerCase()+'/community', payload={title:'Revised',content:'Revised body',category:'经验分享',allowComments:false,tags:['original','new-tag']}
 const old={id:7,title:'Original',content:'Original body',category:'学习讨论',authorId:23,tags:[{name:'original'}],allowComments:false}
 let confirmed=false,readFails=kind==='read'
 try{
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  await page.routeWebSocket('**/*',s=>s.close())
  await page.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
   if(u.origin!==origin){outside.push(m+' '+k);return r.abort()}
   if(m==='PUT'&&k===list+'/7'){writes.push(req.postDataJSON());held.push(r);return}
   if(m!=='GET'){outside.push(m+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:23,role,username:'Editor'})
   if(k===list){
    reads.push(Object.fromEntries(u.searchParams))
    if(confirmed&&readFails){readFails=false;return r.fulfill({status:503,json:{message:'Fixture read failed'}})}
    return ok({items:[confirmed?{...old,...payload}:old,{...old,id:8,title:'Other',authorId:24}],total:2})
   }
   if(k===list+'/7')return ok(old)
   if(k===list+'/8')return ok({...old,id:8,title:'Other',authorId:24})
   if(k==='/api/files/related'){
    fileQueries.push(Object.fromEntries(u.searchParams));return ok(u.searchParams.get('relatedId')==='7'?[{id:110,originalName:'Original.pdf'}]:[])
   }
   return ok(k.endsWith('/stats')?{}:k.endsWith('/comments')?{items:[],total:0}:k.includes('unread-count')?0:[])
  })
  await page.goto(origin+area,{waitUntil:'domcontentloaded'})
  const edit=main.getByRole('button',{name:'Edit',exact:true}), original=main.getByRole('heading',{name:'Original',exact:true})
  await original.waitFor();assert.equal(await edit.count(),1)
  if(kind==='leave'||kind==='detail'){
   await (kind==='detail'?original:main.getByRole('heading',{name:'Other',exact:true})).click({noWaitAfter:true});await main.locator('.prose-readable').filter({hasText:'Original body'}).waitFor()
   assert.equal(await main.getByRole('button',{name:'Edit Post',exact:true}).count(),0)
   if(kind==='detail'){assert.equal(writes.length,0);console.log('PASS ordinary detail has no edit action',mode);return}
   await page.goBack({waitUntil:'commit'});await original.waitFor()
  }
  const input=main.getByPlaceholder('Search posts...')
  await input.fill('applied');await input.press('Enter');await wait(()=>reads.at(-1)?.keyword==='applied','applied query')
  await input.fill('draft');await edit.click();await form.getByText('Original.pdf',{exact:true}).waitFor()
  assert.equal(await title.inputValue(),'Original');await title.fill(payload.title);await body.fill(payload.content)
  await form.getByRole('button',{name:'Study',exact:true}).click();await form.getByRole('button',{name:'Experience',exact:true}).click()
  const tag=form.getByPlaceholder('Add tags (press Enter)');await tag.fill('new-tag');await tag.press('Enter')
  const base=reads.length
  if(kind==='cancel'){await page.getByRole('button',{name:'Cancel',exact:true}).click();await form.waitFor({state:'detached'});assert.deepEqual(writes,[]);assert.equal(reads.length,base);console.log('PASS cancel edit',mode);return}
  if(kind==='busy')await form.evaluate(f=>{f.requestSubmit();f.requestSubmit()})
  else await save.press('Enter')
  await wait(()=>held.length===(kind==='busy'&&!after?2:1),'pending PUT')
  for(const w of writes)assert.deepEqual(w,payload)
  if(after&&kind==='busy'){
   assert(await title.isDisabled());assert(await save.isDisabled());assert(await page.getByRole('button',{name:'Cancel',exact:true}).isDisabled())
   assert.equal(await page.locator('.modal-header button').count(),0)
  }
  if(['http','business','missing','invalid','wrong'].includes(kind)){
   const fail=kind==='http'?{status:503,json:{message:'Fixture rejected'}}:kind==='business'?{json:{code:1001,data:null,message:'Fixture rejected'}}:{json:{code:200,data:kind==='missing'?null:{id:kind==='invalid'?[7]:8,title:'unconfirmed post'}}}
   await held.shift().fulfill(fail)
   if(!after){
    await success.first().waitFor();await form.waitFor({state:'detached'});await wait(()=>reads.length>base,'unintended list refresh')
    await edit.click();assert.equal(await title.inputValue(),'Original');assert.equal(await body.inputValue(),'Original body')
    console.log('PASS baseline false update, lost edits',kind);return
   }
   await form.getByRole('alert').waitFor();assert.equal(await success.count(),0);assert.equal(reads.length,base)
   assert.equal(await title.inputValue(),payload.title);assert.equal(await body.inputValue(),payload.content);await form.getByText('new-tag',{exact:true}).waitFor()
   await form.getByRole('button',{name:'Experience',exact:true}).waitFor();await form.getByText('Original.pdf',{exact:true}).waitFor()
   await save.press('Enter');await wait(()=>held.length===1,'explicit retry');assert.deepEqual(writes[1],payload)
  }
  if(kind==='leave'){await page.goForward({waitUntil:'commit'});await main.locator('.prose-readable').filter({hasText:'Original body'}).waitFor()}
  confirmed=true
  for(const r of held.splice(0))await r.fulfill({json:{code:200,data:{id:kind==='business'?'7':7,...payload}}})
  if(kind==='leave'){
   if(after){await page.waitForTimeout(180);assert.equal(await success.count(),0);assert.equal(reads.length,base)}else await success.first().waitFor()
   assert.equal(writes.length,1);console.log('PASS pending edit after leave',mode);return
  }
  await success.first().waitFor();await form.waitFor({state:'detached'})
  if(kind==='read'){
   await main.getByText('Fixture read failed',{exact:true}).waitFor()
   await main.getByRole('button',{name:'Retry',exact:true}).click()
  }
  await main.getByRole('heading',{name:'Revised',exact:true}).waitFor()
  assert.equal(await input.inputValue(),'draft')
  for(const q of reads.slice(base))assert.deepEqual(q,{page:'1',size:'10',orderBy:'latest',keyword:after?'applied':'draft'})
  assert.equal(reads.length-base,(kind==='read'?2:1)+(kind==='busy'&&!after?1:0))
  assert.deepEqual(fileQueries,[{purpose:'community_post',relatedId:'7'}])
  console.log('PASS ordinary post edit',mode,kind,role,'PUT/GET',writes.length,reads.length-base)
 }finally{await page.close();assert.deepEqual(errors,[]);assert.deepEqual(outside,[])}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 for(const k of process.env.OWN_EDIT_CASES?process.env.OWN_EDIT_CASES.split(','):process.argv.includes('--smoke')?['http','busy']:['http','business','missing','invalid','wrong','busy','read','leave','cancel','detail','ok'])await scenario(b,k)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
