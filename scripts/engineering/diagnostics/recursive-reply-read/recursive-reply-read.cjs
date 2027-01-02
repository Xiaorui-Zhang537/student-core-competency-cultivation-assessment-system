// READ-ONLY diagnostic adapted from evidence e604796 reply-read-recovery.cjs.
// Both exact local products are expected to show the current same failure. No writes allowed.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg, mode] = process.argv.slice(2)
assert(['before', 'after'].includes(mode))
const dist = path.resolve(distArg), after = mode === 'after'
const origin = 'http://127.0.0.1:39837', area = '/teacher/community'
const post = { id: 71, title: 'Discussion fixture', content: 'Sample', category: '学习讨论', authorId: 7 }
const endpoint = '/api/community/posts/71/comments'
const row = id => ({ id, content: 'Comment '+id, createdAt: '2026-01-01T00:00:00Z' })
const pageData = (ids,total=ids.length) => ({items:ids.map(row),total})
const ok = (r,data) => r.fulfill({json:{code:200,data}})
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))
const until = async (f,label) => {
  const end=Date.now()+10000
  while(!await f()){assert(Date.now()<end,label);await pause(25)}
}

async function scenario(browser,kind){
  const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  p.setDefaultTimeout(10000)
  const main=p.locator('main'), text=id=>main.getByText('Comment '+id,{exact:true})
  const parent=text(8).locator('xpath=ancestor::div[@class="flex-1"][1]')
  const retry=parent.getByRole('button',{name:'Retry',exact:true})
  const more=parent.getByRole('button',{name:'Load more',exact:true})
  const notice=parent.getByText('Could not load replies.',{exact:true})
  const reads=[], writes=[], pending=[], unexpected=[], errors=[]
  const waitRead=async()=>{await until(()=>pending.length>0,'missing held read');return pending.shift()}
  const respond=async(r,fail,data)=>{
    const done=p.waitForResponse(x=>x.request()===r.request())
    await (fail?r.fulfill({status:503,json:{message:'Fixture reply read failed'}}):ok(r,data))
    await (await done).finished()
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  }
  try {
    await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
    p.on('pageerror',e=>errors.push(e.message))
    await p.routeWebSocket('**/*',s=>s.close())
    await p.route('**/*',async r=>{
      const u=new URL(r.request().url()), k=u.pathname, m=r.request().method()
      if(u.origin!==origin||m!=='GET'){unexpected.push(m+' '+k);return r.abort()}
      if(!k.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})
      }
      if(k==='/api/users/profile')return ok(r,{id:7,role:'TEACHER',username:'Fixture'})
      if(k==='/api/community/posts/71')return ok(r,post)
      if(k==='/api/community/posts')return ok(r,{items:[post],total:1})
      if(k===endpoint){
        const id=u.searchParams.get('parentId')
        if(!id)return ok(r,pageData([8,9]))
        const q=[Number(id),Number(u.searchParams.get('page')),Number(u.searchParams.get('size'))]
        reads.push(q)
        if(q[0]===8){pending.push(r);return}
        return ok(r,q[0]===9?pageData([91]):pageData([]))
      }
      return ok(r,k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[])
    })
    await p.goto(origin+area,{waitUntil:'domcontentloaded'})
    await main.getByRole('heading',{name:post.title,exact:true}).first().click()
    const initial=await waitRead()
    await text(91).waitFor()
    const scoped=()=>reads.filter(x=>x[0]===8)
    if(kind==='initial'){
      await respond(initial,true)
      if(after){await notice.waitFor();assert(await retry.isEnabled())
        await retry.evaluate(b=>{b.click();b.click()})
        const held=await waitRead();assert(await retry.isDisabled())
        await respond(held,false,pageData([]))
      }
      assert.equal(await retry.count(),0);assert.equal(await notice.count(),0)
      assert.equal(await more.count(),0);assert(await text(91).isVisible())
      assert.deepEqual(scoped(),Array(after?2:1).fill([8,1,10]))
    }else if(kind==='page2'){
      await respond(initial,false,pageData([81],2));await more.click()
      await respond(await waitRead(),true);assert(await text(81).isVisible())
      if(after)await notice.waitFor()
      const recovery=after?retry:more
      await recovery.click();await respond(await waitRead(),false,pageData([82],2))
      assert(await text(81).isVisible());assert(await text(82).isVisible())
      assert.equal(await more.count(),0);assert.equal(await retry.count(),0)
      assert.deepEqual(scoped(),[[8,1,10],[8,2,10],[8,2,10]])
    }else if(kind==='unmount'){
      await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area)
      await respond(initial,true)
      assert.equal(await main.getByRole('button',{name:'Retry',exact:true}).count(),0)
      assert.deepEqual(scoped(),[[8,1,10]])
    }
    assert.equal(reads.filter(x=>x[0]===9).length,1,'sibling was re-read')
    assert.equal(writes.length,0)
    if(after || kind==='unmount')assert.deepEqual(errors,[])
    assert.deepEqual(unexpected,[]);assert.equal(pending.length,0)
    console.log(JSON.stringify({kind,scoped:scoped(),retry:await retry.count(),notice:await notice.count(),writes:writes.length,unexpected,pageErrors:errors}))
  }catch(e){console.error({kind,url:p.url(),errors,unexpected,reads,body:(await p.locator('body').innerText()).slice(0,1500)});throw e}finally{await p.close()}
}
;(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try{for(const kind of ['initial','page2','unmount'])await scenario(browser,kind)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
