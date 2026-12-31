// Diagnostic only. Both frozen builds are expected to exhibit the same pagination gap.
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
  let rows=ids(12,101),expectedDelete=null,dialogs=0,hold=false,pending=null
  let topReads=0
  const calls=[],reads=[],childReads=[],errors=[],outside=[]
  function slice(page,size){
    const total=rows.length,totalPages=Math.ceil(total/size)
    assert(page>0&&page<=totalPages,'all issued page numbers must be in range; do not depend on out-of-range clamping')
    return {items:rows.slice((page-1)*size,page*size).map(n=>obj(n,'Nested '+n,8)),page,size,total,totalPages}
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
        if(hold&&page===2){assert.equal(pending,null);pending={r,page,size,snapshot:slice(page,size)};return}
        return ok(r,slice(page,size))
      }
      return ok(r,k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[])
    })
    await p.goto(origin+area,{waitUntil:'domcontentloaded'});await open();await mounted()
    assert.deepEqual(await rendered(),ids(10,101));assert(await more.isVisible())
    let observed,moreVisible
    if(kind==='delete-visible-page'){
      for(const id of ids(10,101))await remove(id)
      assert.deepEqual(reads,[1]);assert.deepEqual(rows,[111,112]);observed=await rendered();moreVisible=await more.count()>0
      assert.deepEqual(observed,[]);assert.equal(moreVisible,false)
    }else{
      if(kind!=='delete-then-load'){hold=true;await more.click();await until(()=>pending,'held page 2')}
      await remove(101);assert.deepEqual(await rendered(),ids(9,102))
      if(kind==='delete-then-load')await more.click()
      else{
        const {r,page,size,snapshot}=pending;pending=null;hold=false
        await ok(r,kind==='held-old-snapshot'?snapshot:slice(page,size))
      }
      await row(112).waitFor();observed=await rendered();moreVisible=await more.isVisible()
      assert.deepEqual(reads,[1,2])
      assert.deepEqual(observed,kind==='held-old-snapshot'?ids(11,102):[...ids(9,102),112])
      assert.equal(moreVisible,true)
    }
    const readsBeforeReopen=reads.slice()
    assert.equal(await main.getByText('Sibling fixture',{exact:true}).count(),1)
    assert.equal(childReads.filter(x=>x===9).length,1)
    assert.equal(topReads,1+calls.length)
    // Recover via actual list -> post navigation, not an injected refresh handler.
    await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area)
    await open();await mounted()
    if(rows.length>10){await more.click();await row(112).waitFor()}
    const recovered=await rendered()
    assert.deepEqual(recovered,rows);assert.equal(await more.count(),0)
    assert.deepEqual(calls,kind==='delete-visible-page'?ids(10,101):[101])
    assert.equal(dialogs,calls.length);assert.equal(topReads,2+calls.length)
    assert.equal(childReads.filter(x=>x===9).length,2)
    assert.equal(pending,null);assert.deepEqual(errors,[]);assert.deepEqual(outside,[])
    console.log(JSON.stringify({kind,deleted:calls,readsBeforeReopen,retained:rows,observed,moreVisible,recovered,rootReads:topReads,errors:errors.length,unexpected:outside.length}))
  }catch(e){console.error({kind,reads,rows,calls,errors,outside,url:p.url()});throw e}finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
  for(const k of ['delete-then-load','held-current-snapshot','held-old-snapshot','delete-visible-page'])await scenario(b,k)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
