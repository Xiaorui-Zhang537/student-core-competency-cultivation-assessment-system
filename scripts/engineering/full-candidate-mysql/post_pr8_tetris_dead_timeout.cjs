const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const mode=process.argv[3]; assert(['before','after'].includes(mode)); const fixed=mode==='after'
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
     tick:fraction=>{
       // A deterministic column, only within the synchronous production Tetris tick.
       // No persistent RNG replacement and no changes to other Vue or app timers.
       const random=Math.random
       try {Math.random=()=>owner()?fraction:random()
         for(const fn of intervals.values()){stats.intervalExecuted++;fn()}
       } finally {Math.random=random}
     },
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
  const H=initial.length,W=initial[0].length, rotations=H+W
  const tick=async(col,width=W)=>{await p.evaluate(n=>window.tetrisProbe.tick(n),(col+.25)/width);await frame()}
  const release=async()=>{await p.evaluate(()=>window.tetrisProbe.release());await frame()}
  // For this round-robin spawn sequence, each piece descends one row per tick.
  // Before any second piece can stack at the bottom, all W columns have filled it.
  // The immediately following tick clears those W pieces synchronously.
  let fullAt=0,clearAt=0;const occupancy=[]
  for(let t=1;t<=rotations;t++){
    await tick((t-1)%W)
    const expected=Array.from({length:H},()=>Array(W).fill(0))
    for(let born=(t===rotations?W+1:1);born<=t;born++){
      expected[Math.min(H-1,t-born)][(born-1)%W]=1
    }
    const before=await cells();assert.deepEqual(before,expected,`tick ${t} grid mismatch`)
    const pending=await state();assert.equal(pending.pending,fixed?0:1)
    await release();assert.deepEqual(await cells(),before)
    if(t===rotations-1){assert(before.at(-1).every(x=>x===1));fullAt=t}
    if(t===rotations){assert.equal(before.at(-1).filter(Boolean).length,1);clearAt=t}
    occupancy.push(before.flat().join(''))
  }
  const matrixDigest=require('node:crypto').createHash('sha256').update(occupancy.join('\n')).digest('hex')
  // Click an occupied background coordinate underneath a non-interactive app surface.
  const target=await grid.evaluate(el=>{
    const g=el.getBoundingClientRect(),rows=Array.from(el.children),n=rows[0].children.length,s=g.width/n
    for(let r=2;r<rows.length;r++)for(let c=0;c<n;c++){
      const x=g.left+(c+.5)*s,y=g.top+(r+.5)*s,top=document.elementFromPoint(x,y)
      if(rows[r].children[c]?.firstElementChild?.classList.contains('opacity-60')&&top&&!top.closest('a,button,input,textarea,select,[role="button"],[role="menuitem"],label'))return {r,c,x,y}
    }return null
  })
  assert(target,'No occupied non-interactive point')
  const preClick=await cells();preClick[target.r][target.c]=0
  await p.mouse.click(target.x,target.y);await frame();assert.deepEqual(await cells(),preClick)
  // Resize and let useElementSize rebuild the actual grid before resuming ticks.
  await p.setViewportSize({width:1280,height:640})
  await p.waitForFunction(h=>{const g=document.querySelector('div[style*="--grid-rows:"] div.grid.justify-center');return g&&g.children.length>2&&g.children.length!==h},H)
  await frame();const resized=await cells();assert(resized.every(row=>row.every(x=>x===0)))
  await tick(3,resized[0].length);assert.equal((await cells())[0][3],1)
  const pending=await state();assert.equal(pending.pending,fixed?0:1)
  const trigger=p.getByRole('button',{name:'Background & Theme',exact:true})
  async function setting(name){
    const choice=p.getByRole('button',{name,exact:true})
    if(!await choice.isVisible())await trigger.dispatchEvent('click')
    await choice.waitFor();await choice.dispatchEvent('click')
  }
  await setting('None')
  await root.waitFor({state:'detached'});assert.equal(await p.evaluate(()=>localStorage.getItem('backgroundLight')),'none')
  const afterExit=await state();assert.equal(afterExit.intervals,0);assert.equal(afterExit.pending,fixed?0:1)
  await p.evaluate(()=>{window.tetrisProbe.tick(.2);window.tetrisProbe.release()});await frame()
  const afterRelease=await state();assert.equal(afterRelease.executed-afterExit.executed,fixed?0:1);assert.equal(afterRelease.intervalExecuted,afterExit.intervalExecuted)
  await setting('Tetris')
  await root.waitFor();await p.waitForFunction(()=>window.tetrisProbe.stats().intervals===1)
  await delay(400);const fresh=await cells();assert.deepEqual(fresh,resized)
  assert.equal(await p.evaluate(()=>localStorage.getItem('backgroundLight')),'tetris')
  await tick(5,fresh[0].length);assert.equal((await cells())[0][5],1)
  await release()
  await setting('None');await root.waitFor({state:'detached'})
  const final=await state()
  assert.equal(final.intervalScheduled,2);assert.equal(final.intervalCancelled,2)
  assert.equal(final.pending,0);assert.equal(final.scheduled,fixed?0:rotations+2);assert.equal(final.executed,final.scheduled)
  assert.deepEqual(errors,[]);assert.deepEqual(bad,[])
  console.log(JSON.stringify({role,mode,gridDimensions:[H,W],fullAt,clearAt,matrixDigest,clicked:[target.r,target.c],resized:[resized.length,resized[0].length],pending,afterExit,afterRelease,final,requests,errors,bad}))
 }catch(e){console.error(JSON.stringify({role,stats:await state().catch(()=>null),requests,bad,errors,url:p.url()}));throw e}
 finally{await ctx.close()}
}
;(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox'],executablePath:process.env.CHROMIUM_EXECUTABLE});try{
for(const role of process.env.TETRIS_ROLE?[process.env.TETRIS_ROLE]:['student','teacher'])await run(browser,role)
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
