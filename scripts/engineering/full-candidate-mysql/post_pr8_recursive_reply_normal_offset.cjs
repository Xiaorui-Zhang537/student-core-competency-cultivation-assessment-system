// Normal compiled teacher community -> post -> nested Load more. All requests
// are intercepted. Foreign changes are in-memory snapshots. Only the two
// owner-supersession controls allow one explicitly asserted in-memory POST.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),origin='http://127.0.0.1:39839',area='/teacher/community'
const post={id:71,title:'Fixture discussion',content:'Post body',category:'学习讨论',authorId:31}
const ok=(r,data)=>r.fulfill({json:{code:200,data}})
const range=(n,start=101)=>Array.from({length:n},(_,i)=>start+i)
const obj=(id,content,parentId)=>({id,content,authorId:7,postId:71,parentId,createdAt:new Date(Date.UTC(2026,0,1)-id*1000).toISOString()})
const until=async(f,label)=>{const end=Date.now()+16000;while(!await f()){assert(Date.now()<end,label);await new Promise(r=>setTimeout(r,20))}}
async function scenario(browser,kind){
  const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});p.setDefaultTimeout(16000)
  const main=p.locator('main'),scope=label=>main.getByText(label,{exact:true}).locator('xpath=ancestor::div[@class="flex-1"][1]')
  const parent=scope('Parent fixture'),sibling=scope('Sibling fixture')
  const more=parent.getByRole('button',{name:'Load more',exact:true}),retry=parent.getByRole('button',{name:'Retry',exact:true})
  const oldRows=range(kind==='deep-prefix'?25:12),initial=oldRows.slice(0,10)
  let rows=oldRows.slice(),topReads=0,hold=false,revision=0
  const reads=[],held=[],childReads=[],writes=[],errors=[],forbidden=[],checkpoints=[]
  function slice(requested,size) {
    // PageHelper 6.1.0 Page.setTotal only clamps to a nonzero page count.
    const total=rows.length,page=total===0?requested:Math.min(requested,Math.ceil(total/size))
    return {items:rows.slice((page-1)*size,page*size).map(n=>obj((n+revision)%2?String(n):n,'Nested '+n,8)),page,size,total}
  }
  const rendered=()=>parent.locator('p').allTextContents().then(all=>all.filter(x=>/^Nested \d+$/.test(x)).map(x=>+x.split(' ')[1]))
  const exact=async expected=>{await until(async()=>JSON.stringify(await rendered())===JSON.stringify(expected),'visible '+expected);checkpoints.push(expected.length)}
  const open=async()=>{await main.locator('[role=button] h3').filter({hasText:post.title}).first().click();await p.waitForURL(u=>u.pathname!==area);await main.getByText('Sibling fixture',{exact:true}).waitFor();await exact(rows.slice(0,10))}
  const next=async page=>{await until(()=>held.length,'held page '+page);const req=held.shift();assert.equal(req.page,page);return req}
  async function release(req,how='ok'){
    const {r,page,size}=req
    const response=p.waitForResponse(x=>x.request()===r.request())
    if(how==='fail')await r.fulfill({status:503,json:{message:'fixture read failure'}})
    else{
      const data=slice(page,size)
      if(how==='older')Object.assign(data,{items:[obj(800,'Nested 800',8)],total:1,page:1,size:10})
      if(how==='bad-page')data.page='01'
      if(how==='bad-size')data.size=false
      if(how==='bad-clamp')data.page=1
      if(how==='duplicate')data.items[1]={...data.items[0],id:String(data.items[0].id)}
      if(how==='bad-scope')data.items[0].parentId=9
      await ok(r,data)
    }
    await (await response).finished();await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  }
  async function clickRetry(){await retry.waitFor();assert(await retry.isEnabled());await retry.evaluate(b=>{b.click();b.click()})}
  async function finished(want,sequence,expectedTop=1){
    await exact(want);assert.deepEqual(reads,sequence);assert.equal(held.length,0);assert.equal(topReads,expectedTop)
    assert.equal(await retry.count(),0);assert.equal(await more.count(),want.length<rows.length?1:0)
  }
  try{
    await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
    p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>{forbidden.push('dialog '+d.type());return d.dismiss()})
    await p.routeWebSocket('**/*',s=>s.close())
    await p.route('**/*',async r=>{
      const u=new URL(r.request().url()),k=u.pathname,m=r.request().method()
      if(kind.startsWith('supersede-')&&u.origin===origin&&m==='POST'&&k==='/api/community/posts/71/comments'&&!writes.length){
        const body=r.request().postDataJSON();assert.deepEqual(body,{content:'Owner refresh fixture',parentId:8});writes.push(body)
        rows=range(3,301);return ok(r,obj(301,'Nested 301',8))
      }
      if(u.origin!==origin||m!=='GET'){forbidden.push(m+' '+k);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      if(k==='/api/users/profile')return ok(r,{id:7,role:'TEACHER',username:'Fixture'})
      if(k==='/api/community/posts/71')return ok(r,post)
      if(k==='/api/community/posts')return ok(r,{items:[post],total:1})
      if(k==='/api/community/posts/71/comments'){
        const pid=u.searchParams.get('parentId'),page=Number(u.searchParams.get('page')),size=Number(u.searchParams.get('size'))
        if(!pid){topReads++;return ok(r,{items:[obj(8,'Parent fixture',null),obj(9,'Sibling fixture',null)],total:2})}
        assert.equal(size,10)
        if(pid!=='8'){
          childReads.push([Number(pid),page])
          if(pid==='9'&&kind==='repair-second-failure')return ok(r,{items:range(11,501).slice((page-1)*size,page*size).map(n=>obj(n,'Sibling '+n,9)),page,size,total:11})
          return ok(r,{items:[],total:0})
        }
        reads.push(page);if(hold){held.push({r,page,size});return}return ok(r,slice(page,size))
      }
      return ok(r,k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[])
    })
    await p.goto(origin+area,{waitUntil:'domcontentloaded'});await open();hold=true
    await more.evaluate(b=>{b.click();b.click()});const original=await next(2);assert(await more.isDisabled())
    if(kind==='steady'){
      await release(original);await finished(rows,[1,2])
    }else if(['bad-page','bad-size','bad-clamp','duplicate','bad-scope'].includes(kind)){
      // Some malformed cases also carry a real total change. Malformed takes
      // precedence: no automatic prefix reconstruction from an untrusted page.
      if(kind==='duplicate'||kind==='bad-scope')rows=range(13,100)
      await release(original,kind);await retry.waitFor();await exact(initial);assert.deepEqual(reads,[1,2])
      rows=oldRows.slice();await clickRetry();const heldRetry=await next(2);assert(await retry.isDisabled());await release(heldRetry)
      await finished(rows,[1,2,2])
    }else{
      rows=kind==='clamped-shrink'?range(6):kind==='in-range-shrink'?range(11,102):kind==='same-total-overlap'?[100,...range(11)]:kind==='deep-prefix'?range(26,100):kind==='shrink-to-empty'?[]:range(13,100)
      revision++
      await release(original);const first=await next(1);await exact(initial);assert(await more.isDisabled())
      if(kind.startsWith('supersede-')){
        await parent.getByRole('button',{name:'Reply',exact:true}).first().click()
        await parent.locator('textarea').fill('Owner refresh fixture')
        await parent.getByRole('button',{name:'Post Comment',exact:true}).click();const fresh=await next(1)
        if(kind==='supersede-error'){await release(first,'fail');await exact(initial);assert.equal(await retry.count(),0);assert(await more.isDisabled())}
        await release(fresh);await finished(rows,[1,2,1,1],2)
        if(kind==='supersede-success'){await release(first,'older');await finished(rows,[1,2,1,1],2)}
      }else if(kind==='leave-success'||kind==='leave-error'){
        await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area);hold=false
        // A newly mounted owner finishes before the old owner's read settles.
        rows=range(3,301);await open();await finished(rows,[1,2,1,1],2)
        await release(first,kind==='leave-error'?'fail':'ok');await finished(rows,[1,2,1,1],2)
      }else{
        if(kind==='repair-first-failure'){
          await release(first,'fail');await retry.waitFor();await exact(initial);assert.deepEqual(reads,[1,2,1]);await clickRetry()
          await release(await next(1))
        }else await release(first)
        if(rows.length<=10)await finished(rows,[1,2,1])
        else {
          const second=await next(2);await exact(initial)
          if(kind==='repair-second-failure'){
            await release(second,'fail');await retry.waitFor();await exact(initial)
            await sibling.getByRole('button',{name:'Load more',exact:true}).click()
            await sibling.getByText('Sibling 511',{exact:true}).waitFor();await exact(initial);assert.deepEqual(reads,[1,2,1,2])
            await clickRetry();await release(await next(2));await finished(rows,[1,2,1,2,2])
          }else if(kind==='repeat-drift'){
            // Another external change during repair discards staging and stops.
            // Nothing is fetched until the user explicitly retries page one.
            rows=range(6,201);await release(second);await retry.waitFor();await exact(initial);assert.deepEqual(reads,[1,2,1,2])
            await clickRetry();await release(await next(1));await finished(rows,[1,2,1,2,1])
          }else{
            await release(second);await finished(rows.slice(0,20),kind==='repair-first-failure'?[1,2,1,1,2]:[1,2,1,2])
            if(kind==='deep-prefix'){await more.click();await release(await next(3));await finished(rows,[1,2,1,2,3])}
          }
        }
      }
    }
    assert.deepEqual(childReads.filter(x=>x[0]===9).map(x=>x[1]),kind.startsWith('leave-')?[1,1]:kind==='repair-second-failure'?[1,2]:[1])
    // Numeric/string ID representation alternates between snapshots; a surviving
    // child's own recursive read must not rerun simply because the JSON type changes.
    assert.equal(childReads.filter(x=>x[0]===103).length,1)
    assert.deepEqual(errors,[]);assert.deepEqual(forbidden,[])
    assert.equal(writes.length,kind.startsWith('supersede-')?1:0)
    console.log(JSON.stringify({kind,reads,topReads,checkpoints,writes:writes.length,pageErrors:0}))
  }catch(e){console.error({kind,rows,reads,held:held.map(x=>x.page),childReads,errors,forbidden,url:p.url()});throw e}finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
 for(const kind of ['steady','clamped-shrink','in-range-shrink','head-insert','same-total-overlap','shrink-to-empty','deep-prefix','bad-page','bad-size','bad-clamp','duplicate','bad-scope','repair-first-failure','repair-second-failure','repeat-drift','leave-success','leave-error','supersede-success','supersede-error'])await scenario(b,kind)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
