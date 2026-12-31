// Diagnostic, not a production backend test or a fix. No writes are permitted.
// Normal compiled teacher community -> post -> nested Load more; loopback only.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),origin='http://127.0.0.1:39839',area='/teacher/community'
const post={id:71,title:'Fixture discussion',content:'Post body',category:'学习讨论',authorId:31}
const ok=(r,data)=>r.fulfill({json:{code:200,data}})
const ids=(n,start)=>Array.from({length:n},(_,i)=>start+i)
const obj=(id,content,parentId)=>({id,content,authorId:7,postId:71,parentId,createdAt:new Date(Date.UTC(2026,0,1)-id*1000).toISOString()})
const until=async(f,label)=>{const end=Date.now()+12000;while(!await f()){assert(Date.now()<end,label);await new Promise(r=>setTimeout(r,20))}}
async function scenario(browser,kind){
  const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  p.setDefaultTimeout(12000)
  const main=p.locator('main'),parent=main.getByText('Parent fixture',{exact:true}).locator('xpath=ancestor::div[@class="flex-1"][1]')
  const more=parent.getByRole('button',{name:'Load more',exact:true})
  let rows=ids(12,101),topReads=0,secondHeld=null,hold=false
  const reads=[],served=[],childReads=[],errors=[],forbidden=[]
  function slice(requested,size){
    const total=rows.length,totalPages=Math.ceil(total/size)
    // Model effective PageInfo.pageNum for reasonable=true when a previously valid
    // request now exceeds the final available page. No live persistence access.
    const page=Math.min(requested,Math.max(1,totalPages))
    served.push([requested,page,total])
    return {items:rows.slice((page-1)*size,page*size).map(id=>obj(id,'Nested '+id,8)),page,size,total,totalPages}
  }
  const rendered=()=>parent.locator('p').allTextContents().then(all=>all.filter(x=>/^Nested \d+$/.test(x)).map(x=>+x.split(' ')[1]))
  const exact=expected=>until(async()=>JSON.stringify(await rendered())===JSON.stringify(expected),'visible '+expected)
  const open=async()=>{await main.locator('[role=button] h3').filter({hasText:post.title}).first().click();await p.waitForURL(u=>u.pathname!==area);await main.getByText('Sibling fixture',{exact:true}).waitFor();await exact(rows.slice(0,10))}
  try{
    await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
    p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>{forbidden.push('dialog '+d.type());return d.dismiss()})
    await p.routeWebSocket('**/*',s=>s.close())
    await p.route('**/*',async r=>{
      const u=new URL(r.request().url()),k=u.pathname,m=r.request().method()
      if(u.origin!==origin||m!=='GET'){forbidden.push(m+' '+k);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      if(k==='/api/users/profile')return ok(r,{id:7,role:'TEACHER',username:'Fixture'})
      if(k==='/api/community/posts/71')return ok(r,post)
      if(k==='/api/community/posts')return ok(r,{items:[post],total:1})
      if(k==='/api/community/posts/71/comments'){
        const pid=u.searchParams.get('parentId')
        if(!pid){topReads++;return ok(r,{items:[obj(8,'Parent fixture',null),obj(9,'Sibling fixture',null)],total:2})}
        if(pid!=='8'){childReads.push(Number(pid));return ok(r,{items:[],total:0})}
        const page=Number(u.searchParams.get('page')),size=Number(u.searchParams.get('size'))
        assert.equal(size,10);reads.push(page)
        if(hold&&page===2){assert.equal(secondHeld,null);secondHeld={r,page,size};return}
        return ok(r,slice(page,size))
      }
      return ok(r,k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[])
    })
    await p.goto(origin+area,{waitUntil:'domcontentloaded'});await open()
    assert(await more.isEnabled());hold=true;await more.click();await until(()=>secondHeld,'requested page two')
    // Only substitute synthetic foreign-state snapshots; the browser never requests
    // a mutation, and intentionally nothing changes in the stable control.
    if(kind==='clamped-shrink') rows=ids(6,101)
    if(kind==='in-range-shrink') rows=ids(11,102)
    if(kind==='head-insert') rows=ids(13,100)
    const {r,page,size}=secondHeld;secondHeld=null;hold=false
    await ok(r,slice(page,size))
    const observedExpected=kind==='steady'?ids(12,101):kind==='clamped-shrink'?[...ids(10,101),...ids(6,101)]:kind==='in-range-shrink'?[...ids(10,101),112]:[...ids(10,101),110,111,112]
    await exact(observedExpected)
    const observed=await rendered(),dupes=observed.filter((n,i)=>observed.indexOf(n)!==i)
    const missing=rows.filter(n=>!observed.includes(n)),obsolete=observed.filter(n=>!rows.includes(n))
    assert.equal(await more.count(),0);assert.equal(await parent.getByRole('button',{name:'Retry',exact:true}).count(),0)
    assert.deepEqual(reads,[1,2]);assert.equal(topReads,1);assert.equal(childReads.filter(x=>x===9).length,1)
    const beforeReopen=served.slice()
    await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area);await open()
    if(rows.length>10){await more.click();await exact(rows)}
    assert.equal(await more.count(),0);assert.deepEqual(await rendered(),rows)
    assert.equal(topReads,2);assert.equal(childReads.filter(x=>x===9).length,2)
    assert.deepEqual(errors,[]);assert.deepEqual(forbidden,[])
    console.log(JSON.stringify({kind,beforeReopen,observed,actual:rows,dupes,missing,obsolete,more:false,recovered:rows.length,writes:0,pageErrors:0}))
  }catch(e){console.error({kind,rows,reads,served,errors,forbidden,url:p.url()});throw e}finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{
  for(const kind of ['steady','clamped-shrink','in-range-shrink','head-insert'])await scenario(b,kind)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
