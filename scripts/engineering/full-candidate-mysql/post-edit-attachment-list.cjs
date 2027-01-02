// Compiled ordinary editor, two synthetic posts belonging to the same fixture user.
// The read-order comparisons allow only intercepted GETs, never a file mutation.
const assert=require('node:assert/strict'), path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39839'
const wait=async(fn,label)=>{const end=Date.now()+8000;while(!await fn()){assert(Date.now()<end,label);await new Promise(r=>setTimeout(r,20))}}
const record=name=>[{id:17,originalName:name}]
const ok=data=>({json:{code:200,data}})
const rejected={status:503,json:{message:'Fixture read failed'}}
async function scenario(browser,kind){
 const role=['stale','business','same','upload'].includes(kind)?'TEACHER':'STUDENT'
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1080}})
 p.setDefaultTimeout(8000)
 const main=p.locator('main'),form=p.locator('#editPostForm')
 const file=name=>form.getByText(name,{exact:true})
 const rows=form.getByRole('button',{name:'Download',exact:true}),retry=form.getByRole('button',{name:'Retry',exact:true})
 const held=[],ids=[],errors=[],outside=[],uploads=[],uploadIds=[]
 const post=id=>({id,authorId:23,title:'Post '+id,content:'Body '+id,category:'学习讨论',allowComments:true,tags:[]})
 const open=async(id)=>{const n=ids.length;await main.getByRole('button',{name:'Edit',exact:true}).nth(id===7?0:1).click();await wait(()=>ids.length===n+1,'open read '+id);assert.equal(ids.at(-1),id)}
 const close=async()=>{await p.getByRole('button',{name:'Cancel',exact:true}).click();await form.waitFor({state:'detached'})}
 const quiet=()=>p.waitForTimeout(200)
 try{
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
   if(after&&['upload','refresh'].includes(kind)&&u.origin===origin&&m==='POST'&&k==='/api/files/upload'){
    const data=req.postDataBuffer().toString('utf8')
    uploadIds.push(data.match(/name="relatedId"\r\n\r\n(\d+)/)?.[1]);uploads.push(r);return
   }
   if(u.origin!==origin||m!=='GET'){outside.push(m+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
   if(k==='/api/users/profile')return r.fulfill(ok({id:23,role,username:'Owner'}))
   if(k==='/api/community/posts')return r.fulfill(ok({items:[post(7),post(8)],total:2}))
   if(k==='/api/community/posts/7')return r.fulfill(ok(post(7)))
   if(k==='/api/files/related'){
    assert.equal(u.searchParams.get('purpose'),'community_post');ids.push(Number(u.searchParams.get('relatedId')));held.push(r);return
   }
   return r.fulfill(ok(k.endsWith('/stats')?{}:k.endsWith('/comments')?{items:[],total:0}:k.includes('unread-count')?0:[]))
  })
  await p.goto(origin+'/'+role.toLowerCase()+'/community',{waitUntil:'domcontentloaded'})
  await main.getByRole('heading',{name:'Post 7',exact:true}).waitFor()
  await open(7)
  if(kind==='previous'||kind==='upload'){
   await held[0].fulfill(ok(record('A.pdf')));await file('A.pdf').waitFor()
   if(kind==='upload'){
    assert(after)
    await form.locator('input[type=file]').setInputFiles(['one','two'].map(s=>({name:s+'.txt',mimeType:'text/plain',buffer:Buffer.from(s)})))
    await wait(()=>uploads.length===1,'first simulated upload')
   }
   await close();await open(8)
   assert.equal(await rows.count(),after?0:1)
   if(!after)await file('A.pdf').waitFor()
   await held[1].fulfill(ok(record('B.pdf')));await file('B.pdf').waitFor()
   if(kind==='upload'){
    await uploads[0].fulfill(ok({id:31}));await wait(()=>uploads.length===2,'second simulated upload');await uploads[1].fulfill(ok({id:32}))
    await quiet();assert.deepEqual(uploadIds,['7','7']);assert.equal(await file('B.pdf').count(),1)
   }
   assert.deepEqual(ids,[7,8])
  }else if(kind==='refresh'){
   assert(after)
   await form.locator('input[type=file]').setInputFiles({name:'test.txt',mimeType:'text/plain',buffer:Buffer.from('fixture')})
   await wait(()=>uploads.length===1,'one simulated upload');await uploads[0].fulfill(ok({id:31}))
   await wait(()=>held.length===2,'upload reread');await held[1].fulfill(ok(record('New.pdf')));await file('New.pdf').waitFor()
   await held[0].fulfill(ok(record('Old.pdf')));await quiet()
   assert.deepEqual(uploadIds,['7']);assert.deepEqual(ids,[7,7]);assert.equal(await file('Old.pdf').count(),0);assert.equal(await file('New.pdf').count(),1)
  }else if(['stale','same','staleError'].includes(kind)){
   await close();const second=kind==='same'?7:8;await open(second)
   await held[1].fulfill(ok(record('New.pdf')));await file('New.pdf').waitFor()
   await held[0].fulfill(kind==='staleError'?rejected:ok(record('Old.pdf')))
   if(kind==='staleError'){await quiet();assert.equal(await file('New.pdf').count(),1);assert.equal(await retry.count(),0)}
   else if(after){await quiet();assert.equal(await file('New.pdf').count(),1);assert.equal(await file('Old.pdf').count(),0)}
   else await file('Old.pdf').waitFor()
   assert.deepEqual(ids,[7,second])
  }else if(kind==='closed'){
   await close();await held[0].fulfill(rejected);await quiet();assert.equal(await form.count(),0);assert.deepEqual(ids,[7])
  }else if(kind==='wrapped'){
   await held[0].fulfill({json:{data:record('Wrapper.pdf')}});await file('Wrapper.pdf').waitFor()
   assert.deepEqual(ids,[7])
  }else if(kind==='empty'){
   await held[0].fulfill(ok([]));await quiet();assert.equal(await form.getByRole('status').count(),0);assert.equal(await rows.count(),0);assert.equal(await retry.count(),0)
   assert.deepEqual(ids,[7])
  }else{
   const title=form.locator('input').first();await title.fill('Unsaved')
   await held[0].fulfill(kind==='http'?rejected:kind==='business'?{json:{code:1001,message:'Fixture read failed',data:null}}:ok(null))
   if(after){
    await retry.waitFor();assert.equal(await title.inputValue(),'Unsaved');assert.equal(await rows.count(),0)
    await retry.click();await wait(()=>ids.length===2,'retry read');await held[1].fulfill(ok(record('A.pdf')));await file('A.pdf').waitFor()
    assert.equal(await title.inputValue(),'Unsaved');assert.deepEqual(ids,[7,7]);assert.equal(await retry.count(),0)
   }else{await quiet();assert.equal(await retry.count(),0);assert.deepEqual(ids,[7])}
  }
  // HTTP/business failures in the old editor escaped the promise, including stale failures.
  const oldUnhandled=!after&&['http','business','closed','staleError'].includes(kind)
  if(oldUnhandled)await wait(()=>errors.length>0,'baseline unhandled rejection');else assert.deepEqual(errors,[])
  assert.deepEqual(outside,[]);console.log('PASS post edit attachment list',mode,kind,role,'file GET ids',ids.join(','))
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 const cases=process.argv.includes('--smoke')?['stale','http']:['previous','stale','same','staleError','http','business','malformed','closed','empty','wrapped',...(after?['upload','refresh']:[])]
 for(const k of cases)await scenario(b,k)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
