// Real compiled post page; all GETs and the one acknowledged POST below are local fixtures.
const assert = require('node:assert/strict'), path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg, mode] = process.argv.slice(2)
assert(['before','after'].includes(mode))
const after = mode === 'after', dist = path.resolve(distArg)
const origin = 'http://127.0.0.1:39838', post = {id:71,title:'Recovery fixture',content:'Sample',category:'学习讨论',authorId:19}
const ok = (r,data) => r.fulfill({json:{code:200,data}})
async function scenario(browser, role, test) {
  const p = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  p.setDefaultTimeout(10000)
  const area = {TEACHER:'/teacher/community',STUDENT:'/student/community',ADMIN:'/admin/moderation/center'}[role]
  const main=p.locator('main'), heading=name=>main.getByRole('heading',{name,exact:true})
  const button=name=>main.getByRole('button',{name,exact:true})
  const retry=button('Retry'), more=button('Load more'), notice=main.getByText('Could not load comments.',{exact:true})
  const calls=[], held=[], writes=[], errors=[], unexpected=[]
  const wait=async f=>{const end=Date.now()+10000;while(!await f()){assert(Date.now()<end,'missing response');await new Promise(r=>setTimeout(r,20))}}
  async function take(order,page){
    await wait(()=>held.some(q=>q.order===order && q.page===page))
    return held.splice(held.findIndex(q=>q.order===order && q.page===page),1)[0].r
  }
  async function settle(r,ids,total){
    const done=p.waitForResponse(res=>res.request()===r.request())
    if(ids===null)await r.fulfill({status:503,json:{message:'fixture read failure'}})
    else await ok(r,{items:ids.map(id=>({id,content:'Row '+id,createdAt:'2026-01-01T00:00:00Z'})),total})
    await(await done).finished()
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  }
  const enter=()=>heading(post.title).first().click()
  const checkRows=async ids=>assert.deepEqual(await main.locator('p.whitespace-pre-line').allTextContents(),ids.map(id=>'Row '+id))
  try{
    await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
    p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
    await p.route('**/*', async r=>{
      const u=new URL(r.request().url()),k=u.pathname,m=r.request().method()
      if(u.origin===origin && m==='POST' && k==='/api/community/posts/71/comments' && test==='refresh'){
        writes.push(r.request().postDataJSON());return ok(r,{id:2,content:'Synthetic comment'})
      }
      if(u.origin!==origin || m!=='GET'){unexpected.push([m,k]);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      if(k==='/api/users/profile')return ok(r,{id:7,role,username:'Fixture'})
      if(k==='/api/community/posts/71')return ok(r,post)
      if(k==='/api/community/posts')return ok(r,{items:[post],total:1})
      if(k==='/api/community/posts/71/comments'){
        if(u.searchParams.has('parentId'))return ok(r,{items:[],total:0})
        assert.equal(u.searchParams.get('size'),'20')
        const order=u.searchParams.get('orderBy'),page=Number(u.searchParams.get('page'))
        calls.push(order+':'+page);held.push({r,order,page});return
      }
      return ok(r,k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[])
    })
    await p.goto(origin+area,{waitUntil:'domcontentloaded'});await enter()
    const first=await take('time',1)
    if(test==='initial'||test==='revisit'){
      if(test==='revisit'){
        await settle(first,[1],41);await heading('41 Comments').waitFor()
        await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area)
        await main.locator('[role=button] h3').filter({hasText:post.title}).click()
        await settle(await take('time',1),null)
      }else await settle(first,null)
      await heading(after?'Comments':(test==='initial'?'0 Comments':'41 Comments')).waitFor()
      assert.equal(await more.count(),after||test==='initial'?0:1)
      await checkRows([]);assert.equal(await retry.count(),after?1:0)
      if(after){
        await notice.waitFor();await retry.evaluate(b=>{b.click();b.click()})
        const duplicate=await take('time',1);assert(await retry.isDisabled())
        await settle(duplicate,[],0);await heading('0 Comments').waitFor()
        assert.equal(await retry.count(),0);assert.equal(await notice.count(),0)
      }
      assert.deepEqual(calls,Array((after?2:1)+(test==='revisit'?1:0)).fill('time:1'))
    }else{
      await settle(first,[1],41);await heading('41 Comments').waitFor()
      if(test==='stale'){
        await more.click();const old=await take('time',2)
        await button('By Hot').click();await settle(await take('hot',1),[3],1)
        await settle(old,null);await checkRows([3]);assert.equal(await retry.count(),0)
        await heading('1 Comments').waitFor();assert.deepEqual(calls,['time:1','time:2','hot:1'])
      }else{
        const page2=test==='page2', sort=test==='sort'
        if(page2)await more.click()
        else if(sort)await button('By Hot').click()
        else {assert.equal(test,'refresh');await main.locator('textarea').first().fill('Synthetic comment');await button('Post Comment').first().click()}
        const order=sort?'hot':'time', page=page2?2:1
        await settle(await take(order,page),null);await checkRows([1]);await heading('41 Comments').waitFor()
        assert(String(await button('By Time').getAttribute('class')).includes('selected-accent'))
        if(after){await notice.waitFor();await retry.click()}
        else if(page2)await more.click()
        else if(sort)await button('By Hot').click()
        if(after||test!=='refresh'){
          await settle(await take(order,page),[2],2)
          await checkRows(page2?[1,2]:[2]);await heading('2 Comments').waitFor()
          assert(String(await button(sort?'By Hot':'By Time').getAttribute('class')).includes('selected-accent'))
        }
        assert.equal(await retry.count(),0)
        const q=order+':'+page
        assert.deepEqual(calls,after||test!=='refresh'?['time:1',q,q]:['time:1',q])
      }
    }
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);assert.deepEqual(held,[])
    assert.equal(writes.length,test==='refresh'?1:0)
    if(writes.length)assert.equal(writes[0].content,'Synthetic comment')
    console.log('PASS top-level comment read recovery',mode,role,test,JSON.stringify({calls,writes:writes.length,errors:errors.length}))
  }catch(e){console.error({mode,role,test,calls,writes,unexpected,errors,url:p.url(),body:(await p.locator('body').innerText()).slice(-1200)});throw e}finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
  for(const test of ['initial','page2','sort','refresh','stale','revisit'])await scenario(b,'TEACHER',test)
  for(const role of ['STUDENT','ADMIN'])await scenario(b,role,'initial')
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
