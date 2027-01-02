// Diagnostic only: normal compiled assistant routes, read-only loopback fixtures.
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path')
const { chromium }=require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg,mode,...only]=process.argv.slice(2)
assert(distArg && mode==='before')
const dist=path.resolve(distArg),fixed=mode==='after',origin='http://127.0.0.1:39218'
const base='/api/ai/conversations',rows=[{id:17,title:'Alpine'},{id:29,title:'Harbour'},{id:31,title:'Willow'}]
const turn=(text,id=7)=>[{id,userTranscript:text}]
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const scenarios=['search','leave-debounce']
async function run(browser,role,scenario) {
 assert(['student','teacher'].includes(role))
 const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1400,height:900},reducedMotion:'reduce'})
 const p=await ctx.newPage(), held=[],ops=[],bad=[],errors=[],expectedIcons=[],seen=[]
 p.setDefaultTimeout(7000)
 p.on('pageerror',e=>errors.push(e.message))
 await ctx.routeWebSocket('**/*',w=>{bad.push('WS');w.close()})
 await ctx.addInitScript(({origin,role})=>{
   if(location.origin!==origin)return
   localStorage.setItem('token','offline-fixture');localStorage.setItem('locale','en-US')
   // Gate only 300 ms timers on demand to exercise the intent-before-debounce boundary.
   // Navigation, rendering, requests, and framework clocks continue normally.
   const nativeSet=window.setTimeout.bind(window),nativeClear=window.clearTimeout.bind(window)
   const heldTimers=new Map();let gate=false,nextFixtureId=-100000
   window.setTimeout=(fn,ms,...args)=>{if(!gate||ms!==300||typeof fn!=='function')return nativeSet(fn,ms,...args)
     const id=nextFixtureId--;heldTimers.set(id,()=>fn(...args));return id}
   window.clearTimeout=id=>{if(!heldTimers.delete(id))nativeClear(id)}
   window.voiceFixtureClock={pause(){gate=true},count(){return heldTimers.size},resume(){gate=false;for(const fn of heldTimers.values())nativeSet(fn,0);heldTimers.clear()}}
   window.EventSource=class {addEventListener(){} close(){}}
 },{origin,role})
 await ctx.route('**/*',async r=>{
   const rq=r.request(),u=new URL(rq.url()),k=u.pathname,m=rq.method()
   if(m!=='GET'){bad.push(m+' '+k);return r.abort()}
   if(u.origin!==origin){
     if(['api.iconify.design','api.simplesvg.com','api.unisvg.com'].includes(u.hostname)&&/^\/[a-z0-9-]+\.json$/.test(k)){
       expectedIcons.push(u.hostname);return r.fulfill({json:{prefix:k.slice(1,-5),icons:{},not_found:(u.searchParams.get('icons')||'').split(',')}})}
     bad.push(m+' '+u.origin+k);return r.abort()
   }
   if(!k.startsWith('/api/')){
     const f=path.resolve(dist,rq.resourceType()==='document'?'index.html':'.'+k)
     if(f.startsWith(dist+path.sep)&&fs.existsSync(f)&&fs.statSync(f).isFile())return r.fulfill({path:f})
     bad.push('missing-static '+k);return r.abort()
   }
   seen.push(k)
   const ok=data=>r.fulfill({json:{code:200,message:'ok',data}})
   if(k==='/api/users/profile')return ok({id:'12',username:'Fixture',role:role.toUpperCase()})
   if(['/api/chat/conversations/my','/api/notifications/my','/api/students/my-courses/paged'].includes(k))return ok({items:[],total:0})
   if(['/api/teachers/contacts','/api/teachers/my-courses'].includes(k))return ok([])
   if(['/api/help/categories','/api/help/articles','/api/help/tickets'].includes(k))return ok([])
   if(k==='/api/notifications/unread/count')return ok(0)
   if(k==='/api/ai/models')return ok({models:[]})
   if(k==='/api/ai/memory'){ops.push('memory');return ok({enabled:true,content:''})}
   let key
   if(k===base){const q=u.searchParams.get('q')||'';assert.deepEqual(Object.fromEntries(u.searchParams),q?{q}:{page:'1',size:'50'});key='list:'+q}
   if(key){
    assert.equal(rq.headers().authorization,'Bearer offline-fixture')
    ops.push(key);held.push({key,route:r});return
   }
   bad.push('unexpected '+k);return r.abort()
 })
 const get=async(key,index=0)=>{for(let i=0;i<400;i++){const v=held.filter(o=>o.key===key)[index];if(v)return v.route;await delay(10)}throw Error('missing '+key+' '+index+': '+JSON.stringify({ops,bad,seen,url:p.url()}))}
 const pause=()=>p.evaluate(()=>window.voiceFixtureClock.pause())
 const resume=()=>p.evaluate(()=>window.voiceFixtureClock.resume())
 const gated=()=>p.evaluate(()=>window.voiceFixtureClock.count())
 const release=async(key,index,data,fault=false)=>{
   const r=await get(key,index)
   const done=p.waitForEvent('requestfinished',{predicate:req=>req===r.request()})
   await r.fulfill(fault?{status:503,json:{code:503,message:'fixture error'}}:{json:{code:200,data}})
   await done
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 }
 const transcript=()=>p.locator('section .break-words').allTextContents()
 const choice=s=>p.locator('aside .divide-y > button').filter({hasText:s})
 const choose=s=>choice(s).getByText(s,{exact:true}).click({force:true})
 const fill=s=>p.locator('aside .search-field').evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}))},s)
 const names=()=>p.locator('aside .divide-y > button .font-medium.truncate').evaluateAll(els=>els.map(el=>el.textContent.trim()))
 const open=async()=>{await p.goto(origin+'/'+role+'/assistant',{waitUntil:'domcontentloaded'});await get('list:')}
 const mounted=async()=>{await open();await release('list:',0,rows);for(let i=0;i<100&&!ops.includes('memory');i++)await delay(10);assert(ops.includes('memory'));await p.getByText('Alpine',{exact:true}).waitFor()}
 // Leave via the authenticated layout's own avatar menu and role-specific Help RouterLink.
 const leave=async()=>{await p.getByRole('button',{name:'Me',exact:true}).first().dispatchEvent('click');await p.locator('a[href="/'+role+'/help"]').dispatchEvent('click');await p.waitForURL('**/'+role+'/help');await p.locator('aside .search-field').waitFor({state:'detached'})}
 const result={}
 try{
  if(scenario==='search'){
   await mounted();await fill('old');await get('list:old');await pause();await fill('new');await release('list:old',0,[{id:29,title:'Wrong search'}])
   assert.equal(await gated(),1);assert(!ops.includes('list:new'));result.duringNewDebounce=await names();assert.deepEqual(result.duringNewDebounce,['Wrong search'])
   await resume();await release('list:new',0,[{id:31,title:'New list'}]);assert.deepEqual(await names(),['New list'])
   await fill('slow');await get('list:slow');await fill('latest');await release('list:latest',0,[{id:31,title:'Latest'}]);await release('list:slow',0,null,true)
   result.afterLateFailure=await names();assert.deepEqual(result.afterLateFailure,[])
   await fill('empty');await release('list:empty',0,[]);assert.deepEqual(await names(),[])
   await fill('error');await release('list:error',0,null,true);assert.deepEqual(await names(),[])
   await fill('recover');await release('list:recover',0,rows);assert.deepEqual(await names(),rows.map(r=>r.title))
  }else if(scenario==='leave-debounce'){
   await mounted();await pause();await fill('abandoned');assert.equal(await gated(),1);await leave();assert.equal(await gated(),1);assert(!ops.includes('list:abandoned'));await resume();await delay(400);result.afterExit=ops.filter(x=>x==='list:abandoned')
   assert.deepEqual(result.afterExit,['list:abandoned']);if(!fixed)await release('list:abandoned',0,[])
  }else throw Error(scenario)
  assert.deepEqual(bad,[]);assert.deepEqual(errors,[]);console.log(JSON.stringify({role,scenario,mode,ops,result,pageErrors:errors.length,unexpected:bad.length,staticIconStubs:expectedIcons.length}))
 }catch(e){console.error(JSON.stringify({role,scenario,ops,bad,errors,seen,url:p.url()}));throw e}finally{await ctx.close()}
}
;(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});try{for(const role of process.env.ASSISTANT_FIXTURE_ROLE?[process.env.ASSISTANT_FIXTURE_ROLE]:['student','teacher'])for(const k of only.length?only:scenarios)await run(browser,role,k)}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
