// Normal admin tools composer. Track groups of the four actual picker registrations,
// independent of minifier names, and count native dispatches while the controls are closed.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode]=process.argv.slice(2),after=mode==='after',dist=path.resolve(bundle),origin='http://127.0.0.1:49123'
assert(['before','after'].includes(mode))
async function run(b){
 const p=await b.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'});p.setDefaultTimeout(40000)
 const faults=[],writes=[],foreign=[]
 try{
  await p.addInitScript(()=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');localStorage.setItem('backgroundLight','none')
   window.EventSource=class{addEventListener(){}close(){}}
   const A=EventTarget.prototype.addEventListener,R=EventTarget.prototype.removeEventListener,records=[],seq=[],groups=[]
   const cap=o=>typeof o==='boolean'?o:!!o?.capture
   const scoped=(o,k)=>o===window&&['resize','scroll'].includes(k)||o===document&&['click','keydown'].includes(k)||o instanceof HTMLElement&&k==='scroll'
   EventTarget.prototype.addEventListener=function(k,fn,o){
    if(!scoped(this,k)||typeof fn!=='function')return A.call(this,k,fn,o)
    const prev=records.find(r=>r.live&&r.target===this&&r.k===k&&r.fn===fn&&r.capture===cap(o));if(prev)return A.call(this,k,prev.w,o)
    const rec={target:this,k,fn,capture:cap(o),live:true,n:0};rec.w=function(...a){++rec.n;return fn.apply(this,a)}
    records.push(rec);seq.push(rec);if(seq.length>4)seq.shift()
    if(seq.map(r=>r.k).join(',')==='resize,scroll,click,keydown'&&seq[0].fn===seq[1].fn&&!seq[0].capture&&seq[1].capture)groups.push([...seq])
    return A.call(this,k,rec.w,o)
   }
   EventTarget.prototype.removeEventListener=function(k,fn,o){
    if(scoped(this,k)){const prev=records.find(r=>r.live&&r.target===this&&r.k===k&&r.fn===fn&&r.capture===cap(o));if(prev){prev.live=false;return R.call(this,k,prev.w,o)}}
    return R.call(this,k,fn,o)
   }
   window.emojiStats=()=>({live:groups.flat().filter(x=>x.live).length,invoked:groups.flat().reduce((sum,x)=>sum+x.n,0),scrollInvoked:groups.flat().filter(x=>x.k==='scroll').reduce((sum,x)=>sum+x.n,0),ancestor:records.filter(r=>r.live&&r.target instanceof HTMLElement&&r.k==='scroll'&&groups.some(g=>g[0].fn===r.fn)).length})
   window.closedInputs=()=>{const count=window.emojiStats().invoked;window.dispatchEvent(new Event('resize'));window.dispatchEvent(new Event('scroll'));document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Shift',bubbles:true}));document.body.dispatchEvent(new MouseEvent('click',{bubbles:true}));return window.emojiStats().invoked-count}
  })
  p.on('pageerror',e=>faults.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  const ticket={id:44,title:'Local support',status:'open',channel:'support',priority:'normal'}
  await p.route('**/*',r=>{
   const u=new URL(r.request().url()),k=u.pathname
   if(u.origin!==origin){foreign.push(u.origin);return r.abort()}
   if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/help/tickets')return ok({items:[ticket],total:1})
   if(k==='/api/admin/help/tickets/44')return ok({ticket,messages:[{id:1,content:'Fixture reply',senderSide:'user'}]})
   return ok(k.includes('unread')?0:k.includes('/users')?{items:[],total:0}:[])
  })
  const press=async loc=>{await loc.waitFor({state:'visible'});await loc.evaluate(el=>el.click())},stats=()=>p.evaluate(()=>window.emojiStats()),fire=()=>p.evaluate(()=>window.closedInputs())
  await p.goto(origin+'/admin/people',{waitUntil:'domcontentloaded'})
  const dock=p.locator('button.dock-item[aria-label="Notifications"]')
  await press(dock);await p.waitForURL(origin+'/admin/tools')
  const input=p.getByPlaceholder('Enter your reply'),trigger=p.locator('form').filter({has:input}).getByRole('button',{name:'Emoji',exact:true}),panel=p.locator('.ui-popover-menu').filter({has:p.getByRole('button',{name:'😀',exact:true})})
  await input.waitFor();await trigger.waitFor()
  const baseline=(await stats()).live;assert(after?baseline===0:baseline>=8&&baseline%4===0)
  const idle=await fire();assert.equal(idle,baseline)
  await input.fill('Draft ');await trigger.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
  const open=async()=>{await press(trigger);await panel.waitFor();assert.equal((await stats()).live,after?4:baseline)}
  const closed=async()=>{await panel.waitFor({state:'detached'});assert.equal((await stats()).live,baseline);assert.equal(await fire(),baseline)}
  await open()
  await trigger.evaluate(async el=>{
   await document.fonts.ready
   const anchor=el.closest('div.relative.inline-block')
   if(!anchor)throw Error('picker anchor missing')
   window.emojiGeometry=()=>{
    const box=document.querySelector('.ui-popover-menu.grid-cols-8'),r=anchor.getBoundingClientRect()
    const viewport={width:window.innerWidth,height:window.innerHeight}
    const down=r.bottom+6,up=Math.max(8,r.top-224-6)
    const expected={left:Math.max(8,Math.min(r.left,viewport.width-240-8)),top:down+224<=viewport.height-8?down:up}
    const actual=box?{left:parseFloat(box.style.left),top:parseFloat(box.style.top)}:null
    return {anchor:{left:r.left,top:r.top,bottom:r.bottom},viewport,actual,expected,scrollInvoked:window.emojiStats().scrollInvoked,rootScroll:document.scrollingElement.scrollTop}
   }
  })
  const matches=g=>g.actual&&Math.abs(g.actual.top-g.expected.top)<2&&Math.abs(g.actual.left-g.expected.left)<2
  await p.waitForFunction(()=>{const g=window.emojiGeometry();return g.actual&&Math.abs(g.actual.top-g.expected.top)<2&&Math.abs(g.actual.left-g.expected.left)<2},{},{polling:25})
  const beforeGeometry=await p.evaluate(()=>window.emojiGeometry())
  const immediate=await trigger.evaluate(()=>{document.scrollingElement.scrollBy({top:42,behavior:'instant'});return window.emojiGeometry()})
  assert.ok(Math.abs(immediate.anchor.top-beforeGeometry.anchor.top)>10,'document scroll moved anchor')
  assert.ok(Math.abs(immediate.expected.top-beforeGeometry.expected.top)>10,'document scroll changes required panel position')
  let afterGeometry
  try{
   await p.waitForFunction(old=>{const g=window.emojiGeometry();return g.actual&&Math.abs(g.actual.top-g.expected.top)<2&&Math.abs(g.actual.left-g.expected.left)<2&&Math.abs(g.anchor.top-old.anchor.top)>10&&Math.abs(g.expected.top-old.expected.top)>10&&g.scrollInvoked>old.scrollInvoked},beforeGeometry,{polling:25})
   afterGeometry=await p.evaluate(()=>window.emojiGeometry())
   assert.ok(matches(afterGeometry))
  }catch(e){console.error(JSON.stringify({beforeGeometry,immediate,final:await p.evaluate(()=>window.emojiGeometry())}));throw e}
  const offset=afterGeometry.anchor.top-beforeGeometry.anchor.top
  console.log(JSON.stringify({mode,beforeGeometry,immediate,afterGeometry,scrollCallbacks:afterGeometry.scrollInvoked-beforeGeometry.scrollInvoked}))
  await press(panel.getByRole('button',{name:'😀',exact:true}));await closed();assert.equal(await input.inputValue(),'Draft 😀')
  await open();await p.keyboard.press('Escape');await closed()
  await open();await press(p.getByRole('heading',{name:'AI Model Visibility'}));await closed()
  await open();await press(trigger);await closed()
  // Two real activations within one render turn: discarded opens must not attach late.
  await trigger.evaluate(el=>{el.click();el.click()});await p.evaluate(()=>new Promise(r=>setTimeout(r,0)));await closed()
  const late=(await stats()).ancestor;assert(after?late===0:late>0,'late closed ancestor handlers = '+late)
  await open();await p.goBack();await p.waitForURL(origin+'/admin/people');await panel.waitFor({state:'detached'})
  const left=(await stats()).live;assert.equal(left,0);assert.equal((await stats()).ancestor,0);assert.equal(await fire(),0)
  assert.deepEqual(faults,[]);assert.deepEqual(writes,[]);assert.deepEqual(foreign,[])
  console.log(JSON.stringify({mode,closedGlobalListeners:baseline,closedDispatches:idle,openGlobalListeners:after?4:baseline,afterDeparture:left,scrollOffset:offset,lateAncestorHandlers:late,pick:'one emoji, draft only',closes:['pick','escape','outside','toggle','route departure'],writes:0,foreign:0,uncaught:0}))
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:JSON.parse(process.env.CHROMIUM_EXTRA_ARGS||'[]')});try{await run(b)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
