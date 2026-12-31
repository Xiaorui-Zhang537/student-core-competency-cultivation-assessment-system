// Candidate only: run unchanged historical diagnostic on the exact baseline separately.
// Normal teacher community list -> post -> own nested comment menu. Loopback fixtures only.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),origin='http://127.0.0.1:39839',area='/teacher/community'
const post={id:71,title:'Fixture discussion',content:'Post body',category:'学习讨论',authorId:31}
const endpoint='/api/community/posts/71/comments'
const ok=(r,data)=>r.fulfill({json:{code:200,data}})
const until=async(f,label)=>{const end=Date.now()+10000;while(!await f()){assert(Date.now()<end,label);await new Promise(r=>setTimeout(r,20))}}
const ids=(n,start)=>Array.from({length:n},(_,i)=>start+i)
const obj=(id,content,parentId)=>({id,content,authorId:7,postId:71,parentId,createdAt:new Date(Date.UTC(2026,0,1)-id*1000).toISOString()})
async function scenario(browser,kind){
  const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  p.setDefaultTimeout(10000)
  const main=p.locator('main'),row=id=>main.getByText('Nested '+id,{exact:true})
  const parent=main.getByText('Parent fixture',{exact:true}).locator('xpath=ancestor::div[@class="flex-1"][1]')
  const more=parent.getByRole('button',{name:'Load more',exact:true})
  const count=['deep-failure','clamped-page'].includes(kind)?26:kind==='complete'?3:kind==='last-row'?1:12
  let rows=ids(count,101),expectedDelete=null,dialogs=0,hold=false
  const pending=[]
  const retry=parent.getByRole('button',{name:'Retry',exact:true})
  const checkpoints=[]
  async function next(page){await until(()=>pending.some(p=>p.page===page),'pending page '+page);return pending.find(p=>p.page===page)}
  async function release(req,how='current'){
    const index=pending.indexOf(req);assert(index>=0);pending.splice(index,1)
    if(how==='fail')return req.r.fulfill({status:503,json:{message:'fixture read failure'}})
    if(how==='clamp'){
      // Simulate a concurrent committed shrink beyond page two's offset. PageInfo
      // reports the clamped actual page. This is synthetic read data, not another write.
      rows=rows.slice(0,7)
      return ok(req.r,slice(1,req.size))
    }
    const data=how==='old'?req.snapshot:slice(req.page,req.size)
    if(how==='deleted-id') data.items[0]=obj(101,'Nested 101',8)
    if(how==='duplicate') data.items[1]={...data.items[0],id:String(data.items[0].id)}
    return ok(req.r,data)
  }
  async function recorded(expected){await until(async()=>JSON.stringify(await rendered())===JSON.stringify(expected),'visible '+expected);checkpoints.push(expected.length)}
  async function liveMore(){await until(()=>more.isEnabled(),'More enabled');await more.click()}
  let topReads=0
  const calls=[],reads=[],childReads=[],errors=[],outside=[]
  function slice(page,size){
    const total=rows.length,totalPages=Math.ceil(total/size)
    assert(page>0&&page<=Math.max(1,totalPages),'all issued page numbers must be in range; do not depend on out-of-range clamping')
    return {items:rows.slice((page-1)*size,page*size).map(n=>obj(n%2?String(n):n,'Nested '+n,8)),page,size,total,totalPages}
  }
  async function remove(id){
    assert(rows.includes(id));expectedDelete=id
    const owner=row(id).locator('xpath=ancestor::div[@class="flex-1"][1]')
    await owner.getByRole('button',{name:'More',exact:true}).first().click()
    await owner.getByRole('button',{name:'Delete',exact:true}).click()
    await row(id).waitFor({state:'detached'});assert.equal(expectedDelete,null)
  }
  const open=async()=>{await main.locator('[role=button] h3').filter({hasText:post.title}).first().click();await p.waitForURL(u=>u.pathname!==area);await main.getByText('Sibling fixture',{exact:true}).waitFor()}
  const mounted=async()=>{await row(rows[0]).waitFor();await row(rows[Math.min(9,rows.length-1)]).waitFor()}
  const rendered=async()=>await parent.locator('p').allTextContents().then(all=>all.filter(x=>/^Nested \d+$/.test(x)).map(x=>+x.split(' ')[1]))
  try{
    await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
    p.on('pageerror',e=>errors.push(e.message))
    p.on('dialog',async d=>{assert.equal(d.type(),'confirm');assert.equal(d.message(),'Delete this comment?');dialogs++;await d.accept()})
    await p.routeWebSocket('**/*',s=>s.close())
    await p.route('**/*',async r=>{
      const u=new URL(r.request().url()),k=u.pathname,m=r.request().method()
      if(u.origin===origin&&m==='DELETE'&&expectedDelete!==null&&k==='/api/community/comments/'+expectedDelete){
        calls.push(expectedDelete);rows=rows.filter(n=>n!==expectedDelete);expectedDelete=null
        return r.fulfill({json:{code:200,message:'Success'}})
      }
      if(u.origin!==origin||m!=='GET'){outside.push(m+' '+k);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      if(k==='/api/users/profile')return ok(r,{id:7,role:'TEACHER',username:'Fixture'})
      if(k==='/api/community/posts/71')return ok(r,post)
      if(k==='/api/community/posts')return ok(r,{items:[post],total:1})
      if(k===endpoint){
        const pid=u.searchParams.get('parentId')
        if(!pid){topReads++;return ok(r,{items:[obj(8,'Parent fixture',null),obj(9,'Sibling fixture',null)],total:2})}
        if(pid!=='8'){childReads.push(Number(pid));return ok(r,{items:[],total:0})}
        const page=Number(u.searchParams.get('page')),size=Number(u.searchParams.get('size'))
        assert.equal(size,10);reads.push(page)
        if(hold){pending.push({r,page,size,snapshot:slice(page,size)});return}
        return ok(r,slice(page,size))
      }
      return ok(r,k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[])
    })
    await p.goto(origin+area,{waitUntil:'domcontentloaded'});await open();await mounted()

    await recorded(rows.slice(0,10))
    if(kind==='complete'||kind==='last-row'){
      hold=true
      await remove(101);await recorded(rows)
      assert.deepEqual(reads,[1]);assert.equal(await more.count(),0)
    }else if(kind==='delete-visible-page'){
      // Every repair stays outstanding while the rest of the original visible rows are removed.
      hold=true
      for(const id of ids(10,101)){await remove(id);await until(()=>pending.length===id-100,'repair after '+id)}
      await recorded([]);assert(await more.isVisible());assert(await more.isDisabled())
      for(const old of pending.slice(0,-1))await release(old,'old')
      assert.deepEqual(await rendered(),[]);await release(await next(1));await recorded([111,112])
      assert.deepEqual(reads,Array(11).fill(1));assert.equal(await more.count(),0)
    }else if(kind==='clamped-page'){
      await liveMore();await recorded(ids(20,101));hold=true
      await remove(107);const saved=ids(20,101).filter(i=>i!==107)
      await release(await next(1));await release(await next(2),'clamp')
      await retry.waitFor();await recorded(saved);await retry.click()
      await release(await next(1));await recorded(rows);assert.equal(await more.count(),0)
      assert.deepEqual(reads,[1,2,1,2,1])
    }else if(kind==='overlap-removed-id'){
      hold=true;await remove(101);const first=await next(1);await remove(102)
      await until(()=>pending.length===2,'two concurrent generations')
      await release(first,'old');await recorded(ids(8,103))
      await release(await next(1),'deleted-id');await retry.waitFor()
      await recorded(ids(8,103));await retry.click();await release(await next(1))
      await recorded(rows);assert.deepEqual(reads,[1,1,1,1]);assert.equal(await more.count(),0)
    }else if(kind==='deep-failure'){
      await liveMore();await recorded(ids(20,101))
      hold=true;await remove(107);const saved=ids(20,101).filter(i=>i!==107)
      await recorded(saved);await release(await next(1))
      await release(await next(2),'fail');await retry.waitFor();await recorded(saved)
      // Retry page two only. The first corrected page remains staged, not mounted.
      await retry.evaluate(b=>{b.click();b.click()});const req=await next(2)
      assert(await retry.isDisabled());await release(req);await recorded(rows.slice(0,20))
      assert.deepEqual(reads,[1,2,1,2,2]);hold=false;await liveMore();await recorded(rows)
      assert.deepEqual(reads,[1,2,1,2,2,3]);assert.equal(await more.count(),0)
    }else if(kind==='leave'){
      hold=true;await remove(101);const obsolete=await next(1)
      await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area)
      await release(obsolete,'fail');hold=false;await open();await mounted()
      await liveMore();await recorded(rows);assert.equal(await retry.count(),0)
      assert.deepEqual(reads,[1,1,1,2])
    }else{
      hold=true
      let old
      if(kind.startsWith('held-')||kind==='prior-failure'){
        await liveMore();old=await next(2)
        if(kind==='prior-failure'){await release(old,'fail');await retry.waitFor()}
      }
      await remove(101);const req=await next(1);await recorded(ids(9,102))
      if(kind.startsWith('held-')){
        await release(old,kind==='held-old'?'old':kind==='held-current'?'current':'fail')
        // Responding to the superseded request must not admit its rows or total.
        await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
        assert.deepEqual(await rendered(),ids(9,102));assert.equal(await retry.count(),0)
      }
      if(kind==='repair-first-failure'||kind==='repair-deleted-id'||kind==='repair-duplicate'){
        await release(req,kind==='repair-first-failure'?'fail':kind==='repair-duplicate'?'duplicate':'deleted-id')
        await retry.waitFor();await recorded(ids(9,102));assert.equal(await more.count(),0)
        await retry.click();await release(await next(1));await recorded(rows.slice(0,10))
        hold=false;await liveMore();await recorded(rows);assert.deepEqual(reads,[1,1,1,2])
      }else if(kind==='delete-then-load'){
        await release(req);await recorded(rows.slice(0,10));hold=false;await liveMore();await recorded(rows)
        assert.deepEqual(reads,[1,1,2])
      }else{
        await release(req);await release(await next(2));await recorded(rows)
        assert.deepEqual(reads,[1,2,1,2])
      }
      assert.equal(await more.count(),0)
    }
    assert.equal(await main.getByText('Sibling fixture',{exact:true}).count(),1)
    const opens=kind==='leave'?2:1
    assert.equal(childReads.filter(x=>x===9).length,opens)
    assert.equal(topReads,opens+calls.length)
    assert.deepEqual(calls,kind==='delete-visible-page'?ids(10,101):['deep-failure','clamped-page'].includes(kind)?[107]:kind==='overlap-removed-id'?[101,102]:[101])
    assert.equal(dialogs,calls.length);assert.equal(pending.length,0)
    assert.deepEqual(errors,[]);assert.deepEqual(outside,[])
    const final=await rendered();assert.deepEqual(final,rows);assert.equal(new Set(final).size,final.length)
    console.log(JSON.stringify({kind,deleted:calls,reads,visibleCounts:checkpoints,final,rootReads:topReads,errors:0,unexpected:0}))
  }catch(e){console.error({kind,reads,rows,calls,errors,outside,url:p.url()});throw e}finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
  for(const k of ['delete-then-load','held-current','held-old','held-failure','delete-visible-page','repair-first-failure','deep-failure','clamped-page','overlap-removed-id','prior-failure','repair-deleted-id','repair-duplicate','complete','last-row','leave'])await scenario(b,k)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
