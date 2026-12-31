// Actual compiled community post page. All API responses, including the single
// accepted reply in each write scenario, are intercepted local fixtures.
// Usage: node recursive-reply-pages.cjs PATH_TO_COMPILED_DIST before|after.
// No external requests/accounts/services are used. Adapted from reply-read-recovery.cjs.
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

const invalidPages = {
  'missing-items': { total: 0 },
  'missing-total': { items: [] },
  'wrong-total': { ...pageData([83]), total: -1 },
  'invalid-id': { items: [{ ...row(83), id: 'invalid-id' }], total: 1 },
  'wrong-parent': { items: [{ ...row(83), parentId: 9 }], total: 1 },
  'wrong-post': { items: [{ ...row(83), postId: 72 }], total: 1 },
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
  const writing=kind==='refresh'||kind.startsWith('stale-')
  let rootReads=0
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
      if(u.origin===origin && k===endpoint && m==='POST' && writing){
        writes.push(r.request().postDataJSON());return ok(r,row(82))
      }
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
        if(!id){rootReads++;return ok(r,pageData([8,9]))}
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
    if(kind==='empty'){
      await respond(initial,false,pageData([]))
      assert.equal(await retry.count(),0);assert.equal(await notice.count(),0)
      assert.equal(await more.count(),0);assert.deepEqual(scoped(),[[8,1,10]])
    }else if(Object.hasOwn(invalidPages,kind)){
      await respond(initial,false,pageData([81],2));await more.click()
      await respond(await waitRead(),false,invalidPages[kind])
      assert.equal(await text(81).count(),1)
      const formerlyDisplayed=['wrong-total','invalid-id','wrong-post','wrong-parent'].includes(kind)
      assert.equal(await text(83).count(),!after && formerlyDisplayed ? 1 : 0)
      if(after){
        await notice.waitFor();assert.equal(await more.count(),0)
        assert.equal(await parent.getByRole('alert').count(),1)
        const attempts=reads.length
        // No descendant reads for any unconfirmed row, including one for another parent.
        assert(!reads.some(x=>x[0]===83||Number.isNaN(x[0])))
        await retry.evaluate(b=>{b.click();b.click()})
        const held=await waitRead();assert(await retry.isDisabled())
        assert.equal(reads.length,attempts+1)
        await respond(held,false,{items:[{...row(82),id:'82',postId:'71',parentId:'8'}],total:'2'})
        await text(82).waitFor();assert.equal(await text(81).count(),1)
        assert.equal(await more.count(),0)
      }
      assert.deepEqual(scoped(),[[8,1,10],[8,2,10],...(after?[[8,2,10]]:[])])
      assert.equal(await retry.count(),0);assert.equal(await notice.count(),0)
    }else if(kind.startsWith('stale-')){
      await respond(initial,false,pageData([81],2));await more.click()
      const old=await waitRead()
      await parent.getByRole('button',{name:'Reply',exact:true}).first().click()
      await parent.locator('textarea').fill('Synthetic reply')
      await parent.getByRole('button',{name:'Post Comment',exact:true}).click()
      const fresh=await waitRead()
      if(kind==='stale-during-refresh'){
        await respond(old,true);assert(await text(81).isVisible());assert(await more.isDisabled())
        assert.equal(await notice.count(),0)
      }
      await respond(fresh,false,pageData([82]));await text(82).waitFor()
      if(kind!=='stale-during-refresh')await respond(old,kind==='stale-error',pageData([83],2))
      assert.equal(await text(81).count(),0);assert.equal(await text(83).count(),0)
      assert.equal(await retry.count(),0);assert.equal(await notice.count(),0)
      assert.equal(await more.count(),0);assert.deepEqual(scoped(),[[8,1,10],[8,2,10],[8,1,10]])
      assert.deepEqual(writes,[{content:'Synthetic reply',parentId:8}])
    }else if(kind==='initial'){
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
    }else if(kind==='refresh'){
      await respond(initial,false,pageData([81],2))
      await parent.getByRole('button',{name:'Reply',exact:true}).first().click()
      await parent.locator('textarea').fill('Synthetic reply')
      await parent.getByRole('button',{name:'Post Comment',exact:true}).click()
      await respond(await waitRead(),true)
      assert(await text(81).isVisible())
      if(after){
        await notice.waitFor();assert.equal(await more.count(),0)
        await retry.click();await respond(await waitRead(),false,pageData([81,82]))
        assert(await text(82).isVisible());assert.equal(await retry.count(),0)
      }else{assert.equal(await retry.count(),0);assert(await more.isVisible())}
      assert.deepEqual(scoped(),Array(after?3:2).fill([8,1,10]))
      assert.deepEqual(writes,[{content:'Synthetic reply',parentId:8}])
    }else if(kind==='unmount'){
      await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area)
      await respond(initial,true)
      assert.equal(await main.getByRole('button',{name:'Retry',exact:true}).count(),0)
      assert.deepEqual(scoped(),[[8,1,10]])
    }
    assert.equal(reads.filter(x=>x[0]===9).length,1,'sibling was re-read')
    if(!writing)assert.equal(writes.length,0)
    assert.equal(rootReads,writing?2:1,'top-level read count changed')
    assert.equal(reads.filter(x=>x[0]===91).length,1,'sibling descendant was re-read')
    if(after || kind==='unmount')assert.deepEqual(errors,[])
    assert.deepEqual(unexpected,[]);assert.equal(pending.length,0)
    console.log('PASS recursive reply recovery',mode,kind,JSON.stringify({scoped:scoped(),rootReads,siblingReads:reads.filter(x=>x[0]===9).length,writes:writes.length,pageErrors:errors.length}))
  }catch(e){console.error({kind,url:p.url(),errors,unexpected,reads,body:(await p.locator('body').innerText()).slice(0,1500)});throw e}finally{await p.close()}
}
;(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try{for(const kind of ['empty','initial','page2','refresh','unmount',...Object.keys(invalidPages),'stale-during-refresh','stale-success','stale-error'])await scenario(browser,kind)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
