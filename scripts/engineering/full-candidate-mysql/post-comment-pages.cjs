// Compiled application, local synthetic GET boundaries only.
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist = path.resolve(process.argv[2]), after = process.argv[3] === 'after'
assert(['before','after'].includes(process.argv[3]))
const origin = 'http://127.0.0.1:39833'
const post = {id:71,title:'Practice discussion',content:'Fixture post',category:'学习讨论',authorId:19}
const ok = (r,data) => r.fulfill({json:{code:200,data}})
const data = (order,page,total=41) => ({
  total, items:Array.from({length: Math.max(0,Math.min(20,total-20*(page-1)))},(_,i)=>{
    const n=20*(page-1)+i+1
    return {id:(order==='hot'?1000:0)+n,content:order+' row '+n,createdAt:'2026-01-01T00:00:00Z'}
  })
})
async function scenario(browser,role,test) {
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(10000)
  const calls=[], held=[], unexpected=[], errors=[]
  const area = {STUDENT:'/student/community', TEACHER:'/teacher/community', ADMIN:'/admin/moderation/center'}[role]
  const main=page.locator('main'), rows=main.locator('p.whitespace-pre-line').filter({hasText:/^(time|hot) row /})
  const more=main.getByRole('button',{name:'Load more',exact:true})
  const wait=async(fn,msg)=>{const end=Date.now()+10000;while(!await fn()){assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,25))}}
  const read=async(order,p)=>{await wait(()=>held.some(q=>q.order===order && q.p===p),'missing '+order+':'+p);return held.splice(held.findIndex(q=>q.order===order&&q.p===p),1)[0].r}
  const displayed=()=>rows.allTextContents()
  const expected=(order,start,end)=>Array.from({length:end-start+1},(_,i)=>order+' row '+(start+i))
  const check=async(list)=>{await wait(async()=>JSON.stringify(await displayed())===JSON.stringify(list),'unexpected rows, expected '+list.length)}
  const pageLabel=n=>main.getByText('Page '+n,{exact:true})
  try {
    await page.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
    page.on('pageerror',e=>errors.push(e.message))
    await page.routeWebSocket('**/*',socket=>socket.close())
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url()),k=u.pathname
      if (r.request().method()!=='GET'||u.origin!==origin){unexpected.push(r.request().method()+' '+u.origin+k);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      if(k==='/api/users/profile')return ok(r,{id:7,role,username:'Fixture'})
      if(k==='/api/community/posts/71')return ok(r,post)
      if(k==='/api/community/posts')return ok(r,{items:[post],total:1})
      if(k==='/api/community/posts/71/comments'){
        if(u.searchParams.has('parentId')) return ok(r,{items:[],total:0})
        assert.equal(u.searchParams.get('size'),'20')
        const order=u.searchParams.get('orderBy'),p=Number(u.searchParams.get('page'))
        calls.push(order+':'+p)
        if(calls.length===1){assert.equal(calls[0],'time:1');return ok(r,data(order,p))}
        held.push({order,p,r}); return
      }
      return ok(r,k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[])
    })
    await page.goto(origin+area,{waitUntil:'domcontentloaded'})
    await main.getByRole('heading',{name:post.title,exact:true}).first().click()
    await check(expected('time',1,20)); await pageLabel(1).waitFor()
    const trigger = ()=>more.evaluate(e=>{e.click();e.click()})
    if(test==='rapid'){
      await trigger()
      const two=await read('time',2)
      if(!after){await ok(await read('time',3),data('time',3));await check([...expected('time',1,20),'time row 41'])}
      else {assert(await more.isDisabled());assert(await pageLabel(1).isVisible())}
      await ok(two,data('time',2))
      if(after){
        await check(expected('time',1,40));await pageLabel(2).waitFor()
        assert.deepEqual(calls,['time:1','time:2'])
        await more.click();await ok(await read('time',3),data('time',3))
      }
      await check(after?expected('time',1,41):[...expected('time',1,20),'time row 41',...expected('time',21,40)])
      assert(await more.isDisabled());await pageLabel(3).waitFor()
      assert.deepEqual(calls,['time:1','time:2','time:3'])
    }else if(test==='retry'){
      await more.click()
      await (await read('time',2)).fulfill({status:503,json:{code:503,message:'fixture read failed'}})
      if(!after)await check([...expected('time',1,20),...expected('time',1,20)])
      const recovery = after ? main.getByRole('button',{name:'Retry',exact:true}) : more
      if(after){await recovery.waitFor();assert(await recovery.isEnabled());await check(expected('time',1,20))}
      await pageLabel(after?1:2).waitFor()
      await recovery.click()
      const n=after?2:3;await ok(await read('time',n),data('time',n))
      await check(after?expected('time',1,40):[...expected('time',1,20),...expected('time',1,20),'time row 41'])
      assert.deepEqual(calls,['time:1','time:2','time:'+n])
    }else if(test==='sort'){
      await more.click();const old=await read('time',2)
      await main.getByRole('button',{name:'By Hot',exact:true}).click()
      await ok(await read('hot',1),data('hot',1,21));await check(expected('hot',1,20))
      const loaded=page.waitForResponse(r=>r.url().includes('/comments?')&&new URL(r.url()).searchParams.get('page')==='2'&&!new URL(r.url()).searchParams.has('parentId'))
      await ok(old,data('time',2));await(await loaded).finished()
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      await check(after?expected('hot',1,20):[...expected('hot',1,20),...expected('time',21,40)])
      assert(await main.getByText('Total '+(after?21:41),{exact:true}).isVisible())
      if(after){await more.click();await ok(await read('hot',2),data('hot',2,21));await check(expected('hot',1,21));assert(await more.isDisabled())}
    }else if(test==='revisit'){
      await more.click();const old=await read('time',2)
      await page.goBack({waitUntil:'commit'});await page.waitForURL(origin+area)
      await main.locator('[role=button] h3').filter({hasText:post.title}).click()
      await ok(await read('time',1),data('time',1,21))
      await main.getByText('Total 21',{exact:true}).waitFor()
      const delivered=page.waitForResponse(r=>r.url().includes('/comments?')&&new URL(r.url()).searchParams.get('page')==='2'&&!new URL(r.url()).searchParams.has('parentId'))
      await ok(old,data('time',2));await(await delivered).finished()
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      await main.getByText('Total '+(after?21:41),{exact:true}).waitFor()
      await check(expected('time',1,20)); await pageLabel(1).waitFor()
    }else if(test==='revert'){
      await main.getByRole('button',{name:'By Hot',exact:true}).click()
      const hot=await read('hot',1)
      await main.getByRole('button',{name:'By Time',exact:true}).click()
      await ok(await read('time',1),data('time',1,25))
      await main.getByText('Total 25',{exact:true}).waitFor()
      const delivered=page.waitForResponse(r=>r.url().includes('/comments?')&&new URL(r.url()).searchParams.get('orderBy')==='hot'&&!new URL(r.url()).searchParams.has('parentId'))
      await ok(hot,data('hot',1,33));await(await delivered).finished()
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      await main.getByText('Total '+(after?25:33),{exact:true}).waitFor()
      await check(expected(after?'time':'hot',1,20))
      assert(String(await main.getByRole('button',{name:'By Time',exact:true}).getAttribute('class')).includes('selected-accent'))
    }else if(test==='sort-failure'){
      await main.getByRole('button',{name:'By Hot',exact:true}).click()
      await (await read('hot',1)).fulfill({status:503,json:{code:503,message:'fixture order read failed'}})
      if(after)await main.getByRole('button',{name:'Retry',exact:true}).waitFor()
      else await wait(()=>more.isEnabled(),'sort request not settled')
      await check(expected('time',1,20))
      const selected = main.getByRole('button',{name:after?'By Time':'By Hot',exact:true})
      await wait(async()=>String(await selected.getAttribute('class')).includes('selected-accent'),'sort selection')
      if(after){
        // Applied rows/order stay paired and selecting the failed order retries it.
        await main.getByRole('button',{name:'By Hot',exact:true}).click()
        await ok(await read('hot',1),data('hot',1,0))
        await check([]);await main.getByRole('heading',{name:'0 Comments',exact:true}).waitFor()
        assert.equal(await more.count(),0)
      }
    }else throw Error('unknown scenario')
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);assert.deepEqual(held,[])
    console.log('PASS top-level comment pages',process.argv[3],role,test,calls.join(','),'visible rows',await rows.count())
  }finally{await page.close()}
}
;(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 const extra=['revisit','sort-failure','revert'], core=['rapid','retry','sort']
 const cases=process.argv.includes('--extra')?extra:process.argv.includes('--smoke')?core:[...core,...extra]
 for(const test of cases)await scenario(browser,'TEACHER',test)
 if(!process.argv.includes('--smoke') && !process.argv.includes('--extra'))
   for(const role of ['STUDENT','ADMIN'])await scenario(browser,role,'retry')
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
