// Run the actual speaking-practice pages with synthetic sessions; no model or audio calls.
const assert = require('node:assert/strict'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir, mode, ...only] = process.argv.slice(2)
assert(dir && ['before','after'].includes(mode))
const fixed = mode === 'after', dist = path.resolve(dir)
const origin = 'http://127.0.0.1:39148', api = '/api/ai/voice/sessions'
async function run(browser,role) {
  assert(['student','teacher'].includes(role))
  const zh = role === 'teacher', lang = zh?'zh-CN':'en-US'
  const [rename,pin,unpin,save,cancel,del,failText] = zh
    ? ['重命名','置顶','取消置顶','保存更改','取消','删除','未能更新这条会话，请重试。']
    : ['Rename','Pin','Unpin','Save Changes','Cancel','Delete','Could not update this session. Please try again.']
  const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1400,height:900},reducedMotion:'reduce'})
  const p=await ctx.newPage(), ops=[], errors=[], unexpected=[], missingPatch=[]
  const data=[{id:17,title:'Alpine',pinned:false},{id:29,title:'Harbour',pinned:false}]
  let fault='',authorized=0
  p.setDefaultTimeout(12000)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',m=>{if(m.type()==='error'&&/patch.*not a function/i.test(m.text()))missingPatch.push(m.text())})
  await p.routeWebSocket('**/*',w=>{unexpected.push('WebSocket');w.close()})
  await p.addInitScript(({origin,lang})=>{
    if(location.origin!==origin)return
    localStorage.setItem('token','offline-fixture');localStorage.setItem('locale',lang)
    window.EventSource=class{close(){}addEventListener(){}}
  },{origin,lang})
  await p.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
    if(u.origin!==origin){unexpected.push(u.origin);return r.abort()}
    if(!k.startsWith('/api/')){
      const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
      return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()
    }
    const ok=data=>r.fulfill({json:{code:200,data,message:'ok'}})
    if(m==='GET'&&k==='/api/users/profile')return ok({id:'12',username:'Fixture',role:role.toUpperCase()})
    if(m==='GET'&&k==='/api/ai/models')return ok({models:[]})
    if(m==='GET'&&k==='/api/ai/memory')return ok(null)
    if(m==='GET'&&k===api){
      assert.equal(u.searchParams.get('page'),'1');assert.equal(u.searchParams.get('size'),'50')
      ops.push('list');return ok(data.slice().sort((a,b)=>Number(b.pinned)-Number(a.pinned)))
    }
    if(m==='GET'&&[api+'/17/turns',api+'/29/turns'].includes(k)){
      const id=Number(k.split('/').at(-2));ops.push('turns:'+id)
      return ok([{id:100+id,sessionId:id,userTranscript:'Turn '+id}])
    }
    if(k===api+'/29'&&['PATCH','DELETE'].includes(m)){
      assert.equal(req.headers().authorization,'Bearer offline-fixture');assert.equal(req.headers()['accept-language'],lang)
      authorized++
      const ix=data.findIndex(s=>s.id===29);assert(ix>=0)
      if(m==='DELETE'){ops.push('delete:29');data.splice(ix,1);return ok({deleted:true})}
      const b=req.postDataJSON();assert.equal(Object.keys(b).length,1);assert(Object.hasOwn(b,'title')||Object.hasOwn(b,'pinned'));ops.push(b)
      if(fault){const code=fault==='http'?503:409;fault='';return r.fulfill({status:code===503?503:200,json:{code,data:null,message:'fixture declined'}})}
      Object.assign(data[ix],b);return ok(data[ix])
    }
    if(m!=='GET'||k.startsWith('/api/ai/voice/')){unexpected.push(m+' '+k);return r.abort()}
    return ok(/unread.*count/.test(k)?0:[])
  })
  const listed=s=>p.locator('aside .divide-y > button').filter({hasText:s})
  const action=(s,t)=>listed(s).getByTitle(t,{exact:true}).click()
  const modal=p.locator('.modal-shell').filter({has:p.getByRole('heading',{name:rename,exact:true})})
  const text=modal.locator('input'), click=t=>modal.getByRole('button',{name:t,exact:true}).click()
  const turn=id=>p.getByText('Turn '+id,{exact:true}).waitFor()
  const missing=()=>p.waitForEvent('console',{predicate:m=>m.type()==='error'&&/patch.*not a function/i.test(m.text())})
  try{
    await p.goto(origin+'/'+role+'/assistant/voice',{waitUntil:'domcontentloaded'});await turn(17);await listed('Harbour').waitFor()
    assert.deepEqual(ops,['list','turns:17'])
    await action('Harbour',rename);await text.fill('   ');await click(save)
    assert(await text.isVisible());await click(cancel);assert.deepEqual(ops,['list','turns:17'])
    await action('Harbour',rename);assert.equal(await text.inputValue(),'Harbour');await text.fill('  Revised Harbour  ')
    if(!fixed){
      await Promise.all([missing(),click(save)]);assert(await text.isVisible());await click(cancel)
      await Promise.all([missing(),action('Harbour',pin)])
      assert(await listed('Harbour').getByTitle(pin,{exact:true}).isVisible());assert.deepEqual(ops,['list','turns:17'])
    }else{
      fault='http';await click(save);await p.getByText(failText,{exact:true}).first().waitFor()
      assert.equal(await text.inputValue(),'  Revised Harbour  ');assert.deepEqual(ops,['list','turns:17',{title:'Revised Harbour'}])
      await click(save);await listed('Revised Harbour').waitFor();await modal.waitFor({state:'hidden'})
      assert.deepEqual(ops.slice(-2),[{title:'Revised Harbour'},'list'])
      // Dismiss the old notice so a fresh business failure cannot pass on stale feedback.
      const notice=p.locator('.toast-card').filter({hasText:failText})
      if(await notice.count()){await notice.getByRole('button').click();await notice.waitFor({state:'hidden'})}
      fault='business';await action('Revised Harbour',pin);await p.getByText(failText,{exact:true}).first().waitFor()
      assert(await listed('Revised Harbour').getByTitle(pin,{exact:true}).isVisible())
      await action('Revised Harbour',pin);await listed('Revised Harbour').getByTitle(unpin,{exact:true}).waitFor()
      assert.match(await p.locator('aside .divide-y > button').first().innerText(),/★\s*Revised Harbour/)
      await action('Revised Harbour',unpin);await listed('Revised Harbour').getByTitle(pin,{exact:true}).waitFor()
      await turn(17);assert.deepEqual(ops,['list','turns:17',{title:'Revised Harbour'},{title:'Revised Harbour'},'list',{pinned:true},{pinned:true},'list',{pinned:false},'list'])
    }
    const title=fixed?'Revised Harbour':'Harbour'
    await listed(title).getByText(title,{exact:true}).click();await turn(29)
    p.once('dialog',d=>d.dismiss());await action(title,del);assert(await listed(title).isVisible())
    p.once('dialog',d=>d.accept());await action(title,del)
    await listed(title).waitFor({state:'hidden'});await turn(17)
    assert.deepEqual(ops.slice(-4),['turns:29','delete:29','list','turns:17'])
    assert.equal(authorized,fixed?6:1);assert.equal(missingPatch.length,fixed?0:2)
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
    console.log(JSON.stringify({mode,role,ops,authorized,missingPatchErrors:missingPatch.length,pageErrors:errors.length,unexpectedCalls:unexpected.length}))
  }finally{await ctx.close()}
}
async function main(){const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
  try{for(const r of only.length?only:['student','teacher'])await run(browser,r)}finally{await browser.close()}}
main().catch(e=>{console.error(e);process.exitCode=1})
