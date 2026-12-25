// Exercise the compiled composer. POSTs, uploads and reads are intercepted in this page only.
const assert=require('node:assert/strict'), path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]), mode=process.argv[3], after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39837', list='/api/community/posts'
const wait=async(f,msg)=>{const end=Date.now()+8000;while(!await f()){assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,20))}}
async function scenario(browser,kind){
 const role=['business','attachment','busy'].includes(kind)?'TEACHER':'STUDENT'
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1080}});p.setDefaultTimeout(8000)
 const main=p.locator('main'),form=p.locator('#createPostForm'),open=main.getByRole('button',{name:'New Post',exact:true})
 const title=form.getByPlaceholder('Title'),body=form.locator('textarea'),tag=form.getByPlaceholder('Add tags (press Enter)')
 const publish=p.getByRole('button',{name:'Publish',exact:true}),success=p.getByText('Your post has been published.',{exact:true})
 const reads=[],creates=[],held=[],uploads=[],errors=[],outside=[]
 const rejected=['http','business','missing'].includes(kind), hasFiles=rejected||['attachment','upload-business','partial-close'].includes(kind)
 let failUpload=true,failRead=kind==='read',confirmed=false
 const payload={title:'Fixture post',content:'Fixture text',category:'经验分享',allowComments:true,tags:['fixture-tag']}
 try{
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
   if(u.origin!==origin){outside.push(m+' '+k);return r.abort()}
   if(m==='POST'&&k===list){creates.push(req.postDataJSON());held.push(r);return}
   if(m==='POST'&&k==='/api/files/upload'){
    const data=req.postDataBuffer().toString(),name=/filename="([^"]+)"/.exec(data)?.[1]
    assert(data.includes('name="relatedId"\r\n\r\n'+(kind==='edit-control'?'1':'91')));assert(data.includes('name="purpose"\r\n\r\ncommunity_post'))
    uploads.push(name)
    if(name==='second.txt'&&failUpload){failUpload=false;return r.fulfill(kind==='upload-business'?{json:{code:1001,data:null,message:'Fixture attachment rejected'}}:{status:503,json:{message:'Fixture attachment rejected'}})}
    return r.fulfill({json:{code:200,data:{id:551}}})
   }
   if(m!=='GET'){outside.push(m+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(file.startsWith(dist+path.sep));return r.fulfill({path:file})}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:7,role,username:'Fixture'})
   if(k===list){
    reads.push(Object.fromEntries(u.searchParams))
    if(confirmed&&failRead){failRead=false;return r.fulfill({status:503,json:{message:'Fixture list unavailable'}})}
    return ok({items:[{id:1,title:'Existing post',content:'Original',authorId:7,category:'学习讨论'}],total:1})
   }
   if(k===list+'/1')return ok({id:1,title:'Existing post',content:'Original',authorId:7})
   return ok(k.endsWith('/stats')?{}:k.endsWith('/comments')?{items:[],total:0}:k.includes('unread-count')?0:[])
  })
  await p.goto(origin+'/'+role.toLowerCase()+'/community',{waitUntil:'domcontentloaded'})
  await main.getByRole('heading',{name:'Existing post',exact:true}).waitFor()
  if(kind==='edit-control'){
   const edit=p.locator('#editPostForm');await main.getByRole('button',{name:'Edit',exact:true}).first().click();await edit.waitFor()
   await edit.locator('input[type=file]').setInputFiles({name:'existing.txt',mimeType:'text/plain',buffer:Buffer.from('fixture')})
   await p.getByText('Attachment has been uploaded.',{exact:true}).first().waitFor()
   assert.deepEqual(uploads,['existing.txt']);assert.deepEqual(creates,[]);assert(await edit.isVisible())
   console.log('PASS neighboring edit auto-upload without optional validator',mode);return
  }
  const search=main.getByPlaceholder('Search posts...')
  await search.fill('applied');await search.press('Enter');await wait(()=>reads.at(-1)?.keyword==='applied','filter submitted')
  await search.fill('unsent')
  await open.press('Enter');await title.fill(payload.title);await body.fill(payload.content)
  await form.getByRole('button',{name:'Study',exact:true}).click();await form.getByRole('button',{name:'Experience',exact:true}).click()
  await tag.fill('fixture-tag');await tag.press('Enter')
  const file=(name)=>({name,mimeType:'text/plain',buffer:Buffer.from('fixture')})
  if(hasFiles){await form.locator('input[type=file]').setInputFiles((rejected?['first.txt']:['first.txt','second.txt']).map(file));await form.getByText('first.txt',{exact:true}).waitFor()}
  const baseline=reads.length
  if(kind==='busy')await form.evaluate(e=>{e.requestSubmit();e.requestSubmit()})
  else await publish.press('Enter')
  const expected=kind==='busy'&&!after?2:1;await wait(()=>held.length===expected,'create count')
  for(const data of creates)assert.deepEqual(data,payload)
  if(rejected){
   const result=kind==='http'?{status:503,json:{message:'Fixture create rejected'}}:kind==='business'?{json:{code:1001,message:'Fixture create rejected',data:null}}:{json:{code:200,data:{title:'No confirmed id'}}}
   await held.shift().fulfill(result)
   if(!after){
    await success.first().waitFor();await form.waitFor({state:'detached'});await open.press('Enter')
    assert.equal(await title.inputValue(),'');assert.equal(await body.inputValue(),'');assert.equal(await form.getByText('first.txt',{exact:true}).count(),0)
    assert.equal(await form.getByText('fixture-tag',{exact:true}).count(),0);assert.deepEqual(uploads,[]);assert.equal(creates.length,1)
    console.log('PASS baseline false success and lost draft',kind);return
   }
   await form.getByRole('alert').waitFor();assert.equal(await success.count(),0)
   assert.equal(await title.inputValue(),payload.title);assert.equal(await body.inputValue(),payload.content)
   await form.getByText('fixture-tag',{exact:true}).waitFor();await form.getByText('first.txt',{exact:true}).waitFor()
   await form.getByRole('button',{name:'Experience',exact:true}).waitFor();assert.deepEqual(uploads,[]);assert.equal(reads.length,baseline)
   await publish.press('Enter');await wait(()=>held.length===1,'explicit retry');assert.deepEqual(creates[1],payload)
  }
  if(after&&kind==='busy'){
   assert(await publish.isDisabled());assert(await title.isDisabled())
   assert.equal(await p.locator('.modal-header button').count(),0);await p.getByRole('button',{name:'Cancel',exact:true}).evaluate(b=>b.click())
   await form.waitFor()
  }
  confirmed=true
  for(const r of held.splice(0))await r.fulfill({json:{code:200,data:{id:91,...payload}}})
  await success.first().waitFor()
  if(['attachment','upload-business','partial-close'].includes(kind)&&after){
   await form.getByRole('alert').waitFor()
   assert.deepEqual(uploads,['first.txt','second.txt']);assert.equal(creates.length,1);assert(await title.isDisabled())
   if(kind==='partial-close') await p.locator('.modal-footer-glass').getByRole('button',{name:'Close',exact:true}).press('Enter')
   else await p.getByRole('button',{name:'Retry attachments',exact:true}).press('Enter')
  }
  await form.waitFor({state:'detached'})
  if(kind==='read'&&after){
   await main.getByText('Fixture list unavailable',{exact:true}).waitFor()
   await main.getByRole('button',{name:'Retry',exact:true}).click()
  }
  await wait(()=>after?reads.length===baseline+(kind==='read'?2:1):reads.slice(baseline).some(q=>q.keyword==='unsent'),'refresh')
  if(after){
   assert.equal(reads.length,baseline+(kind==='read'?2:1))
   for(const q of reads.slice(baseline))assert.deepEqual(q,{page:'1',size:'10',orderBy:'latest',keyword:'applied'})
   assert.equal(creates.length,rejected?2:1)
  }else assert(reads.slice(baseline).some(q=>q.keyword==='unsent'))
  assert.deepEqual(uploads,rejected?['first.txt']:hasFiles?(after&&kind!=='partial-close'?['first.txt','second.txt','second.txt']:['first.txt','second.txt']):[])
  assert.equal(await search.inputValue(),'unsent')
  await open.press('Enter');assert.equal(await title.inputValue(),'');assert.equal(await body.inputValue(),'')
  assert.equal(await form.getByText('fixture-tag',{exact:true}).count(),0);assert.equal(await form.getByText('first.txt',{exact:true}).count(),0)
  console.log('PASS post create',mode,kind,role,'create/upload/reread',creates.length,uploads.length,reads.length-baseline)
 }finally{await p.close();assert.deepEqual(errors,[]);assert.deepEqual(outside,[])}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 for(const k of process.env.POST_CREATE_CASES?process.env.POST_CREATE_CASES.split(','):process.argv.includes('--smoke')?['http','attachment','read']:['http','business','missing','ok','attachment','upload-business','partial-close','busy','read','edit-control'])await scenario(b,k)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
