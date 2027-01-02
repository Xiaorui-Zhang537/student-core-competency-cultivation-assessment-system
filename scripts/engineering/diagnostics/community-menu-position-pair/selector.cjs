// Compiled community create/edit and list sort. Every request is intercepted in this page.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]), mode=process.argv[3], after=mode==='after'
assert(['before','after'].includes(mode));const origin='http://127.0.0.1:39631'
async function run(browser,kind){
 const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:kind==='edit'||kind==='outside'?{width:1024,height:540}:{width:1440,height:1080}})
 page.setDefaultTimeout(8000)
 const reqs=[],errors=[],outside=[],payloads=[]
 const role=kind==='edit'?'TEACHER':'STUDENT', portal=kind==='sort'
 page.on('pageerror',e=>errors.push(e.message))
 try{
  await page.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  await page.routeWebSocket('**/*',s=>s.close())
  await page.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
   if(u.origin!==origin){outside.push(m+' '+k);return r.abort()}
   const item={id:1,title:'Existing post',content:'Original',authorId:7,category:'学习讨论',tags:[]}
   if(m==='POST'&&k==='/api/community/posts'||m==='PUT'&&k==='/api/community/posts/1'){
    payloads.push({m,data:req.postDataJSON()});return r.fulfill({json:{code:200,data:{...item,id:kind==='edit'?1:91}}})
   }
   if(m!=='GET'){outside.push(m+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(file.startsWith(dist+path.sep));return r.fulfill({path:file})}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:7,role,username:'Fixture'})
   if(k==='/api/community/posts'){reqs.push(u.searchParams.get('orderBy'));return ok({items:[item],total:1})}
   if(k==='/api/community/posts/1')return ok(item)
   return ok(k.endsWith('/stats')?{}:k.endsWith('/comments')?{items:[],total:0}:k.includes('unread-count')?0:[])
  })
  await page.goto(origin+'/'+role.toLowerCase()+'/community',{waitUntil:'domcontentloaded'})
  const main=page.locator('main')
  await main.getByRole('heading',{name:'Existing post',exact:true}).waitFor()
  let trigger,form
  if(!portal){
   if(kind==='edit')await main.getByRole('button',{name:'Edit',exact:true}).first().click()
   else await main.getByRole('button',{name:'New Post',exact:true}).press('Enter')
   form=page.locator(kind==='edit'?'#editPostForm':'#createPostForm')
   trigger=form.locator('.ui-pill--select').first();await trigger.waitFor()
  }else{trigger=main.locator('.ui-pill--select').first();await trigger.waitFor()}
  const counts=await trigger.evaluate(async b=>{
   const anchor=b.parentElement, getRect=Element.prototype.getBoundingClientRect
   const geom=()=>getRect.call(anchor),read=()=>{hits++;return geom()}
   let hits=0
   Object.defineProperty(anchor,'getBoundingClientRect',{configurable:true,value:read})
   const adds=new Map(), rems=new Map()
   const add=EventTarget.prototype.addEventListener,rm=EventTarget.prototype.removeEventListener
   const tagged=(self,type)=>['resize','scroll'].includes(type)&&(self===window||self===document.scrollingElement||(self instanceof Element&&self.contains(anchor)))
   EventTarget.prototype.addEventListener=function(t,f,o){if(tagged(this,t))adds.set(f,(adds.get(f)||0)+1);return add.call(this,t,f,o)}
   EventTarget.prototype.removeEventListener=function(t,f,o){if(tagged(this,t))rems.set(f,(rems.get(f)||0)+1);return rm.call(this,t,f,o)}
   const flush=async()=>{await Promise.resolve();await Promise.resolve();await new Promise(r=>requestAnimationFrame(r))}
   const burst=()=>{const was=hits;for(let i=0;i<12;i++)window.dispatchEvent(new Event('scroll'));for(let i=0;i<3;i++)window.dispatchEvent(new Event('resize'));return hits-was}
   // Use native button activation; all geometry samples below use the unwrapped native rect.
   b.click();await flush();const opens=hits
   const menu=document.querySelector('.ui-popover-menu:has(button)'), local=anchor.contains(menu);if(!menu)throw Error('no options')
   const m0=getRect.call(menu), a0=geom(), before={left:m0.left-a0.left,top:m0.top-a0.bottom,width:m0.width,anchorWidth:a0.width}
   const events=burst()
   const xScroll=()=>{let x=anchor.parentElement;while(x&&x!==document.body){if(x.scrollHeight>x.clientHeight&&['scroll','auto'].includes(getComputedStyle(x).overflowY))return x;x=x.parentElement}return null}
   const sc=xScroll();let delta=null
   if(sc){const saved=sc.scrollTop;sc.scrollTop=saved>8?saved-8:saved+8;sc.dispatchEvent(new Event('scroll'));await flush();const a=geom(),m=getRect.call(menu);delta={anchor:a.top-a0.top,menu:m.top-m0.top};sc.scrollTop=saved;sc.dispatchEvent(new Event('scroll'));await flush()}
   const sum=m=>Array.from(m.values()).reduce((x,y)=>x+y,0)
   window.selObs={finish:()=>{const closedBurst=burst();const registrations=sum(adds),removals=sum(rems);delete anchor.getBoundingClientRect;EventTarget.prototype.addEventListener=add;EventTarget.prototype.removeEventListener=rm;return {closedBurst,registrations,removals}}}
   return {opens,events,local,before,delta,registrations:sum(adds)}
  })
  assert.equal(counts.local,!portal)
  assert.equal(counts.events,portal||!after?15:0)
  if(portal||!after){assert(counts.opens>=2);assert(counts.registrations>=3)}else{assert.equal(counts.opens,0);assert.equal(counts.registrations,0)}
  assert(Math.abs(counts.before.width-counts.before.anchorWidth)<2)
  if(!portal){assert(Math.abs(counts.before.left)<1);assert(counts.before.top>=0&&counts.before.top<9)}
  if(counts.delta&&Math.abs(counts.delta.anchor)>0.1)assert(Math.abs(counts.delta.menu-counts.delta.anchor)<1.5)
  const menu=page.locator('.ui-popover-menu:has(button)').last()
  if(kind==='escape'){await page.keyboard.press('Escape');assert(await form.isVisible());assert.equal(await trigger.textContent().then(x=>x.trim()),'Study')}
  else if(kind==='outside'){await form.locator('input[type=text]').first().click();assert(await form.isVisible())}
  else if(kind==='unmount'){await page.locator('.modal-footer-glass').getByRole('button',{name:'Cancel'}).evaluate(e=>e.click());await form.waitFor({state:'detached'})}
  else if(portal){await menu.getByRole('button').nth(1).click();await page.waitForFunction(()=>document.querySelectorAll('.ui-popover-menu:has(button)').length===0)}
  else{await menu.getByRole('button',{name:'Experience',exact:true}).click();await form.getByRole('button',{name:'Experience',exact:true}).waitFor()}
  await menu.waitFor({state:'detached'})
  const end=await page.evaluate(()=>window.selObs.finish());assert.equal(end.closedBurst,0);assert.equal(end.registrations,end.removals)
  if(kind==='create'||kind==='edit'){
   await form.locator('input[type=text]').first().fill('Fixture category');await form.locator('textarea').first().fill('Fixture body')
   const send=page.locator('.modal-footer-glass button[type=submit]');await send.press('Enter')
   await form.waitFor({state:'detached'});assert.equal(payloads.length,1);assert.equal(payloads[0].m,kind==='create'?'POST':'PUT');assert.equal(payloads[0].data.category,'经验分享')
  }else{assert.deepEqual(payloads,[])}
  if(portal){assert.deepEqual(reqs,['latest','hot'])}
  console.log('PASS',mode,kind,JSON.stringify({counts,end,queries:reqs,writes:payloads.length}))
 }finally{await page.close();assert.deepEqual(errors,[]);assert.deepEqual(outside,[])}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE});try{for(const k of ['create','edit','escape','outside','unmount','sort'])await run(b,k)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
