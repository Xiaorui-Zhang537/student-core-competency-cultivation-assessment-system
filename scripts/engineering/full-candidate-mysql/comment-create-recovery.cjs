// Compiled UI with local-only fixtures: no POST leaves Playwright's route handler.
const assert = require('node:assert/strict'), path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg,mode] = process.argv.slice(2)
const dist=path.resolve(distArg), after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39835', endpoint='/api/community/posts/71/comments'
const post={id:71,title:'Practice discussion',content:'Fixture post',category:'学习讨论',authorId:19}
const parent={id:8,content:'Parent fixture',createdAt:'2026-01-01T00:00:00Z'}
const ok=(r,data)=>r.fulfill({json:{code:200,data}})
const until=async(fn,msg)=>{const end=Date.now()+9000;while(!await fn()){assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,25))}}
async function scenario(browser,{reply,role,kind}){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
 p.setDefaultTimeout(9000)
 const main=p.locator('main'), text=main.locator('textarea').last(), send=main.getByRole('button',{name:'Post Comment',exact:true}).last()
 const success=p.getByText('Your comment has been posted.',{exact:true})
 const calls=[],reads=[],unexpected=[],errors=[],pending=[]
 const draft='First draft  with spacing.', next='Different draft while pending.'
 let saved=null, heldDefault=null
 try{
  await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message))
  await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()), k=u.pathname, method=r.request().method()
   if(u.origin===origin && k===endpoint && method==='POST'){calls.push(r.request().postDataJSON());pending.push(r);return}
   if(u.origin!==origin || method!=='GET'){unexpected.push(method+' '+u.origin+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
   if(k==='/api/users/profile')return ok(r,{id:7,role,username:'Fixture'})
   if(k==='/api/community/posts/71')return ok(r,post)
   if(k==='/api/community/posts')return ok(r,{items:[post],total:1})
   if(k===endpoint){
    const parentId=u.searchParams.get('parentId');reads.push(parentId || (u.search?'top':'default'))
    if(kind==='reply-stale-read' && !u.search){heldDefault=r;return}
    if(saved && kind==='refresh-failure' && !parentId && u.searchParams.get('size')==='20')
      return r.fulfill({status:503,json:{message:'Fixture refresh unavailable'}})
    const items=parentId ? (saved && reply && parentId==='8'?[saved]:[]) : [parent,...(saved&&!reply?[saved]:[])]
    return ok(r,{items,total:items.length})
   }
   return ok(r,k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[])
  })
  const area={STUDENT:'/student/community',TEACHER:'/teacher/community',ADMIN:'/admin/moderation/center'}[role]
  await p.goto(origin+area,{waitUntil:'domcontentloaded'})
  await main.getByRole('heading',{name:post.title,exact:true}).first().click()
  await main.getByText(parent.content,{exact:true}).waitFor()
  await until(()=>reads.includes('8'),'initial reply read')
  const open=()=>main.getByRole('button',{name:'Reply',exact:true}).first().click()
  if(reply)await open()
  const preReads=reads.length
  await text.fill('   ');assert(await send.isDisabled())
  await text.fill(draft)
  if(kind==='reply-stale-read'){
   await send.click();await until(()=>pending.length===1,'held write')
   await ok(pending.shift(),{id:10,content:draft})
   await until(()=>!!heldDefault,'reply count refresh')
   await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area)
   await main.locator('[role=button] h3').filter({hasText:post.title}).click()
   await p.waitForURL('**/community/post/71')
   await until(()=>reads.filter(x=>x==='top').length===2,'new detail read')
   await main.getByText(parent.content,{exact:true}).waitFor()
   const delivered=p.waitForResponse(res=>res.request().method()==='GET' && res.url()===origin+endpoint)
   await ok(heldDefault,{items:[],total:31});await(await delivered).finished()
   if(!after)await main.getByRole('heading',{name:'31 Comments',exact:true}).waitFor()
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
   await main.getByRole('heading',{name:(after?'1':'31')+' Comments',exact:true}).waitFor()
   assert.equal(await success.count(),after?0:1)
   assert.deepEqual(calls,[{content:draft,parentId:8}])
   assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
   console.log('PASS comment composer',mode,role,'reply-stale-read','visible total',after?1:31)
   return
  }else if(kind==='reply-leave'){
   await send.click();await until(()=>pending.length===1,'held write')
   await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area)
   await main.getByRole('heading',{name:post.title,exact:true}).first().waitFor()
   const delivered=p.waitForResponse(res=>res.request().method()==='POST' && new URL(res.url()).pathname===endpoint)
   await ok(pending.shift(),{id:10,content:draft})
   await(await delivered).finished()
   if(!after)await success.first().waitFor()
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
   assert.equal(await success.count(),after?0:1)
   assert.equal(reads.filter(x=>x==='default').length,after?0:1)
   assert.deepEqual(calls,[{content:draft,parentId:8}])
   assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
   console.log('PASS comment composer',mode,role,'reply-leave','reads',reads.join(','))
   return
  }else if(kind==='refresh-failure'){
   await send.click();await until(()=>pending.length===1,'accepted write')
  }else if(kind==='busy-edit'){
   await send.evaluate(e=>{e.click();e.click()})
   await until(()=>pending.length===(after?1:2),'rapid submit count')
   if(after)assert(await send.isDisabled())
   await text.fill(next)
  }else{
   await send.click()
   await until(()=>pending.length===1,'failure request')
   await pending.shift().fulfill(kind==='business'?{json:{code:1001,message:'Fixture rejected',data:null}}:{status:503,json:{message:'Fixture rejected'}})
   await p.getByText('Fixture rejected',{exact:true}).first().waitFor()
   if(after){
    await until(()=>send.isEnabled(),'retry button')
    assert.equal(await text.inputValue(),draft);assert.equal(await success.count(),0)
    assert.equal(reads.length,preReads,'no refresh on failed write')
   }else{
    await success.first().waitFor()
    if(reply){await until(async()=>await main.locator('textarea').count()===1,'reply closed');await open()}
    assert.equal(await text.inputValue(),'');await text.fill(draft)
   }
   await send.click();await until(()=>pending.length===1,'explicit retry')
  }
  assert.deepEqual(calls,Array.from({length:kind==='refresh-failure'?1:kind==='busy-edit'?(after?1:2):2},()=>({content:draft,...(reply?{parentId:8}:{})})))
  saved={id:10,content:draft,createdAt:'2026-01-01T01:00:00Z'}
  for(const r of pending.splice(0))await ok(r,saved)
  if(kind==='refresh-failure'){
   await p.getByText('Fixture refresh unavailable',{exact:true}).first().waitFor()
   await main.getByText(parent.content,{exact:true}).waitFor()
   assert.equal(await main.getByText(draft,{exact:true}).count(),0)
   assert.equal(calls.length,1,'refresh does not resend the write')
  }else await main.locator('p.whitespace-pre-line').filter({hasText:draft}).first().waitFor()
  await success.first().waitFor()
  if(kind==='busy-edit'&&after){assert.equal(await text.inputValue(),next);await until(()=>send.isEnabled(),'new draft enabled')}
  else{
    if(reply)await until(async()=>await main.locator('textarea').count()===1,'successful reply closed')
    assert.equal(await text.inputValue(),'')
  }
  if(!reply&&after)assert.equal(reads.filter(x=>x==='default').length,0,'no unscoped duplicate refresh')
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
  console.log('PASS comment composer',mode,role,reply?'reply':'top',kind,'intercepted POSTs',calls.length,'reads',reads.join(','))
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 const core=[{reply:false,role:'TEACHER',kind:'http'},{reply:true,role:'STUDENT',kind:'business'}]
 const extra=[{reply:false,role:'ADMIN',kind:'busy-edit'},{reply:true,role:'TEACHER',kind:'busy-edit'}]
 const refresh={reply:false,role:'TEACHER',kind:'refresh-failure'}
 const leave={reply:true,role:'STUDENT',kind:'reply-leave'}
 const stale={reply:true,role:'TEACHER',kind:'reply-stale-read'}
 for(const test of process.argv.includes('--stale')?[stale]:process.argv.includes('--leave')?[leave]:process.argv.includes('--refresh')?[refresh]:process.argv.includes('--smoke')?core:[...core,...extra,refresh,leave,stale])await scenario(b,test)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
