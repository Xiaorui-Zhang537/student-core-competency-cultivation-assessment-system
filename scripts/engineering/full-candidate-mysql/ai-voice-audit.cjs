// Real built route; requests never leave the browser interceptor. All users, records and writes are synthetic.
const assert = require('node:assert/strict'), path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distPath, mode] = process.argv.slice(2), after = mode === 'after', dist = path.resolve(distPath)
assert(['before','after'].includes(mode))
const trace=(...v)=>{if(process.env.AUDIT_TRACE) console.log(...v)}
const origin='http://127.0.0.1:39820', api='/api/admin/ai/', area='/admin/audit/', qPath=api+'quotas'
const ai=api+'conversations', voice=api+'voice/sessions'
const json=data=>({json:{code:200,data}}), failure=msg=>({status:400,json:{code:400,message:msg}})
const quota=(studentId,n)=>json({studentId:Number(studentId),bonus:{aiChatWeekly:n,doubaoChatWeekly:2,insightWindow:3,voiceChatWeekly:4},base:{},usage:{},limits:{}})
const list=(...ids)=>json({items:ids.map(id=>({id,title:'Fixture '+id})),total:ids.length})
const aiPage=(id,text,totalPages=1)=>json({items:[{id,role:'assistant',content:text}],totalPages})
const voicePage=(id,text,totalPages=1)=>json({items:[{id,userText:text,assistantText:'Answer '+id}],totalPages})
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function wait(f,msg){const end=Date.now()+8500;while(!await f()){assert(Date.now()<end,msg);await sleep(15)}}
async function run(b){
  const page=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1550,height:1250}})
  page.setDefaultTimeout(7500)
  const held=[],log=[],blocked=[],jsErrors=[],fileInfos=[],downloads=[]
  let fileGets=0
  const main=page.locator('main'),txt=s=>main.getByText(s,{exact:true}),btn=s=>main.getByRole('button',{name:s,exact:true})
  const num=main.locator('input[type="number"]').first(), active=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const click=s=>btn(s).click(), select=id=>txt('Fixture '+id).click()
  const expectVisible=s=>txt(s).first().waitFor()
  const missing=async s=>assert.equal(await txt(s).count(),0,'unexpected '+s)
  const take=async(url,user,method='GET',pg,term)=>{
    trace('await',url,user,method,pg)
    const match=x=>!x.used&&x.url.pathname===url&&x.user===String(user)&&x.method===method&&(!pg||x.url.searchParams.get('page')===String(pg))
    await wait(()=>held.some(match),'missing '+[url,user,method,pg]+'; log='+JSON.stringify(log))
    const x=held.find(match);x.used=true
    const params=Object.fromEntries(x.url.searchParams)
    assert.deepEqual(params,pg?{studentId:String(user),...(term?{q:term}:{}),page:String(pg),size:'50'}:{studentId:String(user)})
    return x.route
  }
  const resolve=async(r,response)=>{
    trace('resolve',r.request().url());const received=page.waitForResponse(a=>a.request()===r.request())
    await r.fulfill(response);await (await received).finished();await active()
  }
  const reply=async(url,user,resp,pg,term)=>resolve(await take(url,user,'GET',pg,term),resp)
  const details=(base,id)=>base+'/'+id+'/'+(base===ai?'messages':'turns')
  const more=()=>btn('加载更多').evaluate(e=>{e.click();e.click()})
  const assertNum=async n=>{await wait(async()=>await num.count()&&await num.inputValue()===String(n),'quota input '+n)}
  const adminId=777, user=41, user2=42
  await page.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','synthetic-audit');window.EventSource=class{addEventListener(){}close(){}}})
  page.on('pageerror',e=>{jsErrors.push(e.message);trace('pageerror',e.message)})
  page.on('download',d=>downloads.push(d))
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',async r=>{
    const req=r.request(),url=new URL(req.url()),k=url.pathname,method=req.method()
    if(url.origin!==origin || (method!=='GET' && !(after && method==='PUT' && k===qPath))){
      blocked.push([method,k]);return r.abort()
    }
    if(!k.startsWith('/api/')){const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(file.startsWith(dist+path.sep));return r.fulfill({path:file})}
    if(k==='/api/files/806/info'){fileInfos.push(r);return}
    if(k==='/api/files/806/download'){fileGets++;return r.fulfill({contentType:'application/octet-stream',body:'synthetic-audio-bytes'})}
    if(k==='/api/files/806/stream')return r.fulfill({contentType:'audio/wav',body:'synthetic-audio-bytes'})
    if(k===qPath||k===ai||k===voice||k.startsWith(ai+'/')||k.startsWith(voice+'/')){
      trace('observed',method,k,url.search);log.push([method,k,url.search]);held.push({route:r,url,user:url.searchParams.get('studentId'),method});return
    }
    trace('shell',k)
    if(k==='/api/users/profile')return r.fulfill(json({id:adminId,role:'ADMIN',username:'Fixture Admin'}))
    if(k==='/api/admin/users')return r.fulfill(json({items:[{id:user2,username:'OtherFixture',role:'STUDENT',status:'active'}],total:1,totalPages:1}))
    return r.fulfill(json(/count|total/.test(k)?0:[]))
  })
  try{
    await page.goto(origin+area+user,{waitUntil:'domcontentloaded'})
    const initialQuota=await take(qPath,user)
    if(after){
      // List and first detail are usable while quota is pending or unavailable; no edits are offered.
      await reply(ai,user,list(101,102,103),1)
      await reply(details(ai,101),user,aiPage(11,'Initial A',2),1)
      await expectVisible('Initial A');assert.equal(await num.count(),0);assert(await btn('保存额度').isDisabled())
      await resolve(initialQuota,failure('Fixture missing quota'))
      await expectVisible('Fixture missing quota');await expectVisible('Initial A');assert.equal(await num.count(),0)
      await click('刷新')
      await reply(qPath,user,quota(user2,99))  // mismatched synthetic response is not a writable overview
      assert.equal(await num.count(),0);assert(await btn('保存额度').isDisabled())
      await click('刷新');await reply(qPath,user,json({studentId:user,bonus:{aiChatWeekly:4}}))
      assert.equal(await num.count(),0);assert(await btn('保存额度').isDisabled())
      await click('刷新');await reply(qPath,user,quota(user,0));await assertNum(0)
    }else{
      await active();assert(!log.some(x=>x[1]===ai),'baseline list blocked by quota')
      await resolve(initialQuota,quota(user,0));await reply(ai,user,list(101,102,103),1)
      await reply(details(ai,101),user,aiPage(11,'Initial A',2),1);await expectVisible('Initial A');await assertNum(0)
    }
    // Hold page 2 of A; replace selection with B then C; settle page 2 and B after C.
    await more();const latePage=await take(details(ai,101),user,'GET',2)
    await select(102);const lateB=await take(details(ai,102),user,'GET',1)
    if(after)await missing('Initial A')
    await select(103);await reply(details(ai,103),user,aiPage(13,'Current C',2),1);await expectVisible('Current C')
    await resolve(latePage,aiPage(14,'Old A page two'))
    if(after)await missing('Old A page two');else await expectVisible('Old A page two')
    await resolve(lateB,after?failure('Obsolete detail failed'):aiPage(15,'Old B'))
    if(after){await expectVisible('Current C');await missing('Obsolete detail failed')}else await expectVisible('Old B')
    await num.fill('17')
    const beforeSwitch=log.length
    await click('口语训练')
    if(!after)await reply(qPath,user,quota(user,0))
    await reply(voice,user,list(201,202),1)
    await reply(details(voice,201),user,voicePage(21,'Voice one',2),1);await expectVisible('Voice one')
    await assertNum(after?17:0);assert.equal(log.slice(beforeSwitch).filter(x=>x[1]===qPath).length,after?0:1)
    if(after){
      // Retain page 1 if read fails; retry exactly the same page, once even on repeated clicks.
      await more();await reply(details(voice,201),user,failure('Voice page two unavailable'),2)
      await expectVisible('Voice page two unavailable');await expectVisible('Voice one')
      const retryCount=log.length
      await btn('重试').evaluate(b=>{b.click();b.click()});await reply(details(voice,201),user,voicePage(22,'Voice two'),2)
      await expectVisible('Voice one');await expectVisible('Voice two');await missing('Voice page two unavailable')
      assert.equal(log.length-retryCount,1)
      // A pending first page must not overwrite a newer selection; switching back and forth also supersedes lists.
      await select(202);const lateTurn=await take(details(voice,202),user,'GET',1)
      await click('AI问答');const lateList=await take(ai,user,'GET',1)
      await click('口语训练');await reply(voice,user,failure('Voice list unavailable'),1)
      await expectVisible('Voice list unavailable');await assertNum(17)
      await resolve(lateList,list(999));await resolve(lateTurn,voicePage(23,'Obsolete turn'))
      await missing('Fixture 999');await missing('Obsolete turn');await expectVisible('Voice list unavailable')
      const onlyList=log.length
      await btn('重试').evaluate(b=>{b.click();b.click()});await reply(voice,user,list(202),1);await reply(details(voice,202),user,failure('Voice first page unavailable'),1)
      await expectVisible('Voice first page unavailable');await expectVisible('Fixture 202')
      await click('重试');await reply(details(voice,202),user,json({items:[{id:24,userText:'Recovered turn',assistantText:'Answer 24',userAudioFileId:806}]}),1);await expectVisible('Recovered turn')
      assert.deepEqual(log.slice(onlyList).map(x=>x[1]),[voice,details(voice,202),details(voice,202)])
      await assertNum(17)
      // Verify a normal export, then hold another export at metadata until after navigation.
      await click('导出ZIP');await wait(()=>fileInfos.length===1,'current audio metadata')
      await resolve(fileInfos[0],json({originalName:'turn.wav'}));await wait(()=>downloads.length===1,'current ZIP')
      assert.equal(downloads[0].suggestedFilename(),'voice_audit_41.zip')
      const bytes=await require('node:fs/promises').readFile(await downloads[0].path())
      assert(bytes.subarray(0,2).equals(Buffer.from('PK')) && bytes.includes(Buffer.from('audio/turn_001_Q_unknown_time_806.wav')) && bytes.includes(Buffer.from('synthetic-audio-bytes')))
      assert.equal(fileGets,1)
      await click('导出ZIP');await wait(()=>fileInfos.length===2,'old audio metadata')
      // Explicit save only: real control, stubbed transport, sanity-check exact payload/current owner and no duplicate writes.
      await btn('保存额度').evaluate(b=>{b.click();b.click()})
      const saving=await take(qPath,user,'PUT')
      assert.deepEqual(saving.request().postDataJSON(),{aiChatBonusWeekly:17,doubaoChatBonusWeekly:2,insightBonusWindow:3,voiceChatBonusWeekly:4})
      // Navigate by real return and table-row controls to a different synthetic student while old save is pending.
      await click('返回');await page.waitForURL('**/admin/people')
      const row=page.locator('tr:visible').filter({hasText:'OtherFixture'})
      await row.locator('td').last().getByRole('button').click()
      await page.getByRole('button',{name:'AI/口语审计',exact:true}).click();await page.waitForURL('**/admin/audit/42*')
      await reply(qPath,user2,quota(user2,7));await reply(ai,user2,list(301),1)
      await reply(details(ai,301),user2,aiPage(31,'Other audit'),1);await expectVisible('Other audit');await assertNum(7)
      await resolve(saving,quota(user,17));await resolve(fileInfos[1],json({originalName:'old.wav'}))
      assert.equal(fileGets,1);assert.equal(downloads.length,1)
      await assertNum(7);await missing('Recovered turn');assert.equal(await page.getByText('额度已更新',{exact:true}).count(),0)
      assert.equal(log.filter(x=>x[0]==='PUT').length,1)
      // Return from an in-flight quota refresh. A late failure cannot clear the next visit, even for the same student.
      await click('刷新');const old=await take(qPath,user2)
      await click('返回');await page.waitForURL('**/admin/people');await row.waitFor()
      await page.goBack({waitUntil:'commit'})
      await reply(ai,user2,list(),1);await reply(qPath,user2,quota(user2,8));await assertNum(8)
      await resolve(old,failure('Old user refresh failed'));await missing('Old user refresh failed');await assertNum(8)
      // Existing query contract remains unchanged: user input is used on next list request, not on quota/details.
      const search=main.locator('aside input').first()
      await search.fill('needle');await page.waitForURL('**q=needle*')
      await click('口语训练');await reply(voice,user2,list(),1,'needle');await assertNum(8)
    }
    assert.deepEqual(jsErrors,[]);assert.deepEqual(blocked,[]);assert.deepEqual(held.filter(x=>!x.used).map(x=>x.url.toString()),[])
    console.log('PASS',mode,JSON.stringify({reads:log.filter(x=>x[0]==='GET').length,mockedWrites:log.filter(x=>x[0]==='PUT').length,blocked,jsErrors}))
  }catch(e){console.error('URL',page.url(),'BODY',(await page.locator('body').innerText().catch(()=>'' )).slice(0,2400),'ERRORS',jsErrors,'READS',JSON.stringify(log));throw e}
  finally{await page.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{await run(b)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
