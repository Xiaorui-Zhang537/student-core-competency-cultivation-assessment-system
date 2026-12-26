// User-triggered retry only. The real detail GET increments views; all responses here are intercepted.
const assert = require('node:assert/strict'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg, mode] = process.argv.slice(2), after = mode === 'after'
assert(['before', 'after'].includes(mode))
const dist = path.resolve(distArg), origin = 'http://127.0.0.1:39898'
const bases = {TEACHER:'/teacher/community', STUDENT:'/student/community', ADMIN:'/admin/moderation/center'}
const success = data => ({json:{code:200, data}})
const card = id => ({id,title:'Listed '+id,authorId:19,category:'学习讨论'})
const error = status => ({status,json:{message:'Fixture detail '+status}})
const until = async (fn,msg) => { const end=Date.now()+12000; while (!await fn()) {assert(Date.now()<end,msg); await new Promise(r=>setTimeout(r,20))} }
async function run(b,role,test) {
  const page=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce'}); page.setDefaultTimeout(12000)
  const main=page.locator('main'), held=[], reads=[], comments=[], files=[], unexpected=[], errors=[]
  const zh=test==='repeat', base=bases[role]
  const retry=main.getByRole('button',{name:zh?'重试':'Retry',exact:true})
  const failed=main.getByRole('status').filter({hasText:zh?'暂时无法加载此帖子。':'Could not load this post.'})
  const missing=main.getByText(zh?'帖子未找到。':'Post not found.',{exact:true})
  const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const enter=async id=>{const count=held.length;await main.getByRole('heading',{name:'Listed '+id,exact:true}).first().click();await until(()=>held.length===count+1,'detail request')}
  const settle=async(index,payload)=>{
    const r=held[index]
    if(payload==='network'){const rejected=page.waitForEvent('requestfailed',{predicate:req=>req===r.request()});await r.abort('connectionfailed');await rejected}
    else {const res=page.waitForResponse(v=>v.request()===r.request());await r.fulfill(payload);await(await res).finished()}
    await frames()
  }
  try {
    await page.addInitScript(lang=>{localStorage.setItem('token','fixture');localStorage.setItem('locale',lang);window.EventSource=class{addEventListener(){} close(){}}},zh?'zh-CN':'en-US')
    page.on('pageerror',e=>errors.push(e.message));await page.routeWebSocket('**/*',r=>r.close())
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url()),k=u.pathname
      if(u.origin!==origin||r.request().method()!=='GET'){unexpected.push(k);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      if(k==='/api/users/profile')return r.fulfill(success({id:7,role,username:'Fixture'}))
      if(k==='/api/community/posts')return r.fulfill(success({items:[card(71),card(72)],total:2}))
      const m=k.match(/^\/api\/community\/posts\/(71|72)(\/comments)?$/)
      if(m){
        if(m[2]){comments.push(+m[1]);return r.fulfill(success({items:[],total:0}))}
        assert.equal(u.search,'');reads.push(+m[1]);held.push(r);return
      }
      if(k==='/api/files/related'){
        assert.equal(u.searchParams.get('purpose'),'community_post');files.push(+u.searchParams.get('relatedId'));return r.fulfill(success([]))
      }
      return r.fulfill(success(k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[]))
    })
    await page.goto(origin+base,{waitUntil:'domcontentloaded'});await enter(71)
    const normal=success({...card(71),title:'Confirmed'})
    const first={network:'network',empty:success(null),absent:{json:{code:200,message:'Success'}},'404':error(404),'403':error(403),
      mismatch:success(card(72)),malformed:success({unexpected:true}),normal}
    await settle(0,first[test] || error(503))
    const noRetry=['404','empty','absent','403'].includes(test)
    if(test==='normal'){
      await main.getByRole('heading',{name:'Confirmed',exact:true}).waitFor()
      await until(()=>comments.length===1&&files.length===1,'normal children')
    } else if(!after || noRetry){
      await missing.waitFor();assert.equal(await retry.count(),0);assert.equal(await failed.count(),0)
      if(test==='403')await page.getByText('Fixture detail 403',{exact:true}).first().waitFor()
      assert.deepEqual(comments,[]);assert.deepEqual(files,[])
    } else {
      await failed.waitFor();assert.equal(await missing.count(),0);assert.equal(await retry.isEnabled(),true)
      assert.deepEqual(reads,[71]);assert.deepEqual(comments,[]);assert.deepEqual(files,[])
      await retry.evaluate(b=>{b.click();b.click()})
      await until(()=>held.length===2,'explicit retry missing');await frames()
      assert.deepEqual(reads,[71,71]);assert.equal(await retry.count(),0);assert.deepEqual(comments,[]);assert.deepEqual(files,[])
      if(test.startsWith('late-')){
        const next=test==='late-same'?71:72
        await page.goBack({waitUntil:'commit'});await page.waitForURL(origin+base);await enter(next)
        await settle(2,success({...card(next),title:'New visit'}));await main.getByRole('heading',{name:'New visit',exact:true}).waitFor()
        await settle(1,test==='late-same'?normal:error(503))
        await main.getByRole('heading',{name:'New visit',exact:true}).waitFor()
        assert.deepEqual(reads,[71,71,next]);assert.equal(await failed.count(),0);assert.equal(await retry.count(),0)
        assert.deepEqual(comments,[next]);assert.deepEqual(files,[next])
      } else {
        let n=1
        if(test==='repeat'){
          await settle(n++,error(503));await failed.waitFor();assert.deepEqual(comments,[]);assert.deepEqual(files,[])
          await retry.click();await until(()=>held.length===3,'second explicit retry')
        }
        await settle(n,normal);await main.getByRole('heading',{name:'Confirmed',exact:true}).waitFor()
        await until(()=>comments.length===1&&files.length===1,'confirmed children')
        assert.equal(await failed.count(),0);assert.equal(await retry.count(),0);assert.deepEqual(reads,Array(n+1).fill(71))
        assert.deepEqual(comments,[71]);assert.deepEqual(files,[71])
      }
    }
    if(!after||noRetry||test==='normal')assert.deepEqual(reads,[71])
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
    console.log('PASS post detail recovery',mode,role,test,JSON.stringify({reads,comments,files}))
  } catch(e){console.error({mode,role,test,reads,comments,files,errors,unexpected,text:(await main.innerText().catch(()=>'' )).slice(0,800)});throw e}
  finally{await page.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try{for(const role of Object.keys(bases))await run(b,role,'recover')
    for(const s of ['network','repeat','late-other','late-same','empty','absent','404','403','mismatch','malformed','normal'])await run(b,'TEACHER',s)
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
