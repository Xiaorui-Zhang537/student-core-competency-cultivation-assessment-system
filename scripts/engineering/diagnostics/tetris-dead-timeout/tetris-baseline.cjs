const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]), origin='http://127.0.0.1:39219'
const delay=ms=>new Promise(r=>setTimeout(r,ms))
async function run(browser,role){
 const ctx=await browser.newContext({reducedMotion:'reduce',viewport:{width:1360,height:900},colorScheme:'light',serviceWorkers:'block'})
 const p=await ctx.newPage(),bad=[],errors=[],requests=[]
 p.setDefaultTimeout(10000)
 p.on('pageerror',e=>errors.push(e.message))
 await ctx.routeWebSocket('**/*',w=>{bad.push('WS');w.close()})
 await ctx.addInitScript(({origin})=>{
   if(location.origin!==origin)return
   localStorage.setItem('token','offline-fixture');localStorage.setItem('locale','en-US')
   localStorage.setItem('darkMode','false');localStorage.setItem('themeName','light')
   localStorage.setItem('backgroundLight','tetris');localStorage.setItem('backgroundDark','none')
   localStorage.setItem('cursorTrailMode','off')
   window.EventSource=class {addEventListener(){} close(){}}
   const native={st:window.setTimeout.bind(window),ct:window.clearTimeout.bind(window),si:window.setInterval.bind(window),ci:window.clearInterval.bind(window)}
   let id=-10000,intervals=new Map(),timeouts=new Map()
   const stats={scheduled:0,executed:0,cancelled:0,intervalScheduled:0,intervalCancelled:0,intervalExecuted:0}
   const owner=()=>/\/assets\/Tetris-[\w-]+\.js/.test(new Error().stack)
   // Scope gates to precisely the Tetris production chunk's 1000ms interval and 500ms timeout.
   // No other timers or framework clocks are changed.
   window.setInterval=(f,ms,...args)=>{if(ms!==1000||!owner())return native.si(f,ms,...args)
     const key=id--;intervals.set(key,()=>f(...args));stats.intervalScheduled++;return key}
   window.clearInterval=key=>{if(intervals.delete(key)){stats.intervalCancelled++;return}native.ci(key)}
   window.setTimeout=(f,ms,...args)=>{if(ms!==500||!owner())return native.st(f,ms,...args)
     const key=id--;timeouts.set(key,()=>f(...args));stats.scheduled++;return key}
   window.clearTimeout=key=>{if(timeouts.delete(key)){stats.cancelled++;return}native.ct(key)}
   window.tetrisProbe={
     stats:()=>({...stats,pending:timeouts.size,intervals:intervals.size}),
     tick:()=>{for(const fn of intervals.values()){stats.intervalExecuted++;fn()}},
     release:()=>{for(const f of [...timeouts.values()]){stats.executed++;f()}timeouts.clear()},
   }
 },{origin})
 await ctx.route('**/*',async r=>{
  const q=r.request(),u=new URL(q.url()),k=u.pathname
  if(q.method()!=='GET'){bad.push(q.method()+' '+k);return r.abort()}
  if(u.origin!==origin){
   if(['api.iconify.design','api.simplesvg.com','api.unisvg.com'].includes(u.hostname)&&/^\/[a-z0-9-]+\.json$/.test(k))return r.fulfill({json:{prefix:k.slice(1,-5),icons:{},not_found:(u.searchParams.get('icons')||'').split(',')}})
   bad.push('external '+u.origin+k);return r.abort()
  }
  if(!k.startsWith('/api/')){
    const f=path.resolve(dist,q.resourceType()==='document'?'index.html':'.'+k)
    if(f.startsWith(dist+path.sep)&&fs.existsSync(f)&&fs.statSync(f).isFile())return r.fulfill({path:f})
    bad.push('missing-static '+k);return r.abort()
  }
  const ok=data=>r.fulfill({json:{code:200,message:'ok',data}});requests.push(k)
  if(k==='/api/users/profile')return ok({id:12,username:'Fixture',role:role.toUpperCase()})
  if(['/api/chat/conversations/my','/api/notifications/my','/api/students/my-courses/paged'].includes(k))return ok({items:[],total:0})
  if(['/api/teachers/contacts','/api/teachers/my-courses'].includes(k))return ok([])
  if(k==='/api/notifications/unread/count')return ok(0)
  if(k==='/api/ai/models')return ok({models:[]})
  if(k==='/api/ai/conversations')return ok([])
  if(k==='/api/ai/memory')return ok({enabled:true,content:''})
  bad.push('unexpected '+k);return r.abort()
 })
 const root=p.locator('div[style*="--grid-rows:"]')
 const grid=root.locator('div.grid.justify-center')
 const state=()=>p.evaluate(()=>window.tetrisProbe.stats())
 const frame=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 const cells=()=>grid.locator(':scope > div').evaluateAll(rows=>rows.map(row=>Array.from(row.children).map(cell=>cell.querySelector(':scope > div').classList.contains('opacity-60')?1:0)))
 try{
  await p.goto(origin+'/'+role+'/assistant',{waitUntil:'domcontentloaded'})
  await root.waitFor();await p.waitForFunction(()=>window.tetrisProbe.stats().intervals===1 && document.querySelectorAll('div[style*="--grid-rows:"] div.grid.justify-center > div').length>2)
  await p.waitForFunction(()=>document.querySelectorAll('div[style*="--grid-rows:"] div.grid.justify-center > div:first-child > div').length>10)
  await delay(850)
  const initial=await cells()
  assert(initial.length>2 && initial[0].length>10)
  assert(initial.every(row=>row.every(x=>x===0)))
  const visual=[]
  for(let i=0;i<3;i++){
    await p.evaluate(()=>window.tetrisProbe.tick());await frame()
    await p.waitForFunction(n=>document.querySelectorAll('div[style*="--grid-rows:"] .opacity-60').length===n,i+1,{timeout:3000})
    const before=await cells(),active=before.flat().filter(Boolean).length
    assert.equal(active,i+1); assert.equal(before[0].filter(Boolean).length,1)
    const pending=await state();assert.equal(pending.pending,1)
    await p.evaluate(()=>window.tetrisProbe.release());await frame()
    const after=await cells()
    assert.deepEqual(after,before)
    visual.push({tick:i+1,active,unchanged:true})
  }
  await p.evaluate(()=>window.tetrisProbe.tick());await frame()
  const pending=await state();assert.equal(pending.pending,1)
  await p.getByRole('button',{name:'Background & Theme',exact:true}).dispatchEvent('click')
  const choices=p.getByRole('button',{name:'None',exact:true})
  assert.equal(await choices.count(),1)
  await choices.first().dispatchEvent('click')
  await root.waitFor({state:'detached'});assert.equal(await p.evaluate(()=>localStorage.getItem('backgroundLight')),'none')
  const afterExit=await state();assert.equal(afterExit.intervals,0);assert.equal(afterExit.pending,1)
  await p.evaluate(()=>{window.tetrisProbe.tick();window.tetrisProbe.release()});await frame()
  const final=await state();assert.equal(final.executed-afterExit.executed,1);assert.equal(final.intervalExecuted,afterExit.intervalExecuted)
  assert.deepEqual(errors,[]);assert.deepEqual(bad,[])
  console.log(JSON.stringify({role,gridDimensions:[initial.length,initial[0].length],visual,pending,afterExit,final,requests,errors,bad}))
 }catch(e){console.error(JSON.stringify({role,stats:await state().catch(()=>null),requests,bad,errors,url:p.url()}));throw e}
 finally{await ctx.close()}
}
;(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox'],executablePath:process.env.CHROMIUM_EXECUTABLE});try{
for(const role of process.env.TETRIS_ROLE?[process.env.TETRIS_ROLE]:['student','teacher'])await run(browser,role)
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
