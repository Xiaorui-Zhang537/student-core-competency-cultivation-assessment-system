// Real compiled route, loopback-only fixtures. Clock-controlled lifetimes plus native timer/resume checks.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode,report]=process.argv.slice(2),after=mode==='after',dist=path.resolve(bundle),origin='http://127.0.0.1:39149'
assert(['before','after'].includes(mode)&&report)
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex')
async function open(b,role,route){
 const p=await b.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce',colorScheme:'light',serviceWorkers:'block'})
 const errors=[],denied=[],reads=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(30000)
 await p.addInitScript(({role})=>{
  localStorage.setItem('locale','en-US');localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none')
  if(role!=='GUEST')localStorage.setItem('token','fixture-spark-token')
  window.EventSource=class{static OPEN=1;readyState=1;addEventListener(){}removeEventListener(){}close(){}}
  // Provide a repeatable six-draw stream ONLY while the mounted star factory/timer runs.
  // Do not read or alter reactive state, do not substitute the rendering or update callback.
  const rows=[],make=()=>({seed:3715,calls:0,actual:0,held:true,cleared:false,applied:0})
  const scoped=(row,fn)=>{const orig=Math.random;Math.random=()=>{row.calls++;row.seed=(Math.imul(row.seed,1664525)+1013904223)>>>0;return row.seed/4294967296};try{return fn()}finally{Math.random=orig}}
  const from=Array.from;let awaiting=null
  Array.from=function(...args){
   if(args[0]&&Object.keys(args[0]).length===1&&args[0].length===18&&!args[0][Symbol.iterator]&&typeof args[1]==='function'){
    const r=make(),a=scoped(r,()=>from.apply(this,args));if(r.calls===108&&a.every(v=>v&&'lifespan' in v&&'id' in v&&'delay' in v))awaiting=r
    return a
   }
   return from.apply(this,args)
  }
  const start=window.setInterval.bind(window),clear=window.clearInterval.bind(window)
  window.setInterval=function(fn,ms,...args){
   if(ms!==100||!awaiting)return start(fn,ms,...args)
   const r=awaiting;awaiting=null;rows.push(r);r.tick=()=>{if(r.cleared)throw Error('retired interval');scoped(r,()=>fn(...args))}
   r.id=start(()=>{if(!r.held){r.tick();r.actual++}},ms)
   return r.id
  }
  window.clearInterval=id=>{const r=rows.find(r=>r.id===id);if(r)r.cleared=true;return clear(id)}
  const set=CSSStyleDeclaration.prototype.setProperty
  let counter=0
  CSSStyleDeclaration.prototype.setProperty=function(k,...args){if(k==='--scale'||k==='--delay')counter++;return set.call(this,k,...args)}
  window.spProbe={rows,get count(){return counter}}
 },{role})
 await p.routeWebSocket('**/*',ws=>ws.close())
 await p.route('**/*',r=>{
  const q=r.request(),u=new URL(q.url()),k=decodeURIComponent(u.pathname)
  if(q.method()==='GET'&&u.hostname==='api.dicebear.com'&&/^\/7\.x\/[a-z-]+\/png$/.test(k))return r.fulfill({contentType:'image/png',headers:{'access-control-allow-origin':'*'},body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1sAAAAASUVORK5CYII=','base64')})
  if(q.method()==='GET'&&['api.iconify.design','api.simplesvg.com','api.unisvg.com'].includes(u.hostname)&&/^\/[a-z0-9-]+\.json$/.test(k))return r.fulfill({headers:{'access-control-allow-origin':'*'},json:{prefix:k.slice(1,-5),icons:{},not_found:(u.searchParams.get('icons')||'').split(',')}})
  if(q.method()!=='GET'||u.origin!==origin){denied.push(q.method()+' '+u.origin+k);return r.abort()}
  if(k.startsWith('/api/')){
   reads.push(k)
   const data=k==='/api/users/profile'?{id:24,role,username:'Fixture'}:k.endsWith('/paged')||/\/api\/(?:chat\/conversations\/my|notifications\/my|chat\/messages)$/.test(k)?{items:[],total:0}:/unread.*count/i.test(k)?0:[]
   return r.fulfill({json:{code:200,data}})
  }
  const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
  if(!f.startsWith(dist+path.sep)||!fs.existsSync(f))return r.fulfill({status:404,body:''})
  return r.fulfill({path:f})
 })
 await p.goto(origin+route,{waitUntil:'domcontentloaded',timeout:80000})
 await p.locator('svg.sparkle').first().waitFor()
 assert.equal(new URL(p.url()).pathname,route)
 return {p,reads,async stop(){await p.close();assert.deepEqual(denied,[]);assert.deepEqual(errors,[])}}
}
async function audit(p,label,index){
 await p.waitForFunction(i=>window.spProbe.rows.length===i+1&&document.querySelectorAll('nav svg.sparkle').length===18,index)
 const row=await p.evaluate(async({index,after})=>{
  const probe=window.spProbe,r=probe.rows[index],span=document.querySelector('nav svg.sparkle').parentElement
  const text=span.textContent,observe=()=>Array.from(span.querySelectorAll('svg.sparkle'))
  let seed=3715,expectedCalls=0
  const next=()=>{++expectedCalls;seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  const generate=()=>{const x=next()*100+'%',y=next()*100+'%',color=next()>.5?'#9E7AFF':'#FE8BBB',delay=next()*2+'s',scale=String(next()+.3),life=next()*10+5
   const st=document.createElement('div').style;st.left=x;st.top=y
   return {view:[st.left,st.top,delay,scale,color],life}}
  const oracle=Array.from({length:18},()=>generate())
  function eq(a,b,why){if(JSON.stringify(a)!==JSON.stringify(b))throw Error(why+': '+JSON.stringify(a)+' != '+JSON.stringify(b))}
  const view=e=>[e.style.left,e.style.top,e.style.getPropertyValue('--delay'),e.style.getPropertyValue('--scale'),e.firstElementChild.getAttribute('fill')]
  let nodes=observe();eq(r.calls,108,'initial draws');eq(nodes.map(view),oracle.map(x=>x.view),'initial stars')
  const shape=nodes[0].outerHTML.match(/d="([^"]{100,})"/)?.[1],css=getComputedStyle(nodes[0])
  const geometry=[nodes[0].getAttribute('width'),nodes[0].getAttribute('height'),nodes[0].getAttribute('viewBox'),css.animationName,css.animationDuration,css.animationIterationCount,shape]
  if(!shape||geometry[0]!=='21'||geometry[1]!=='21'||geometry[2]!=='0 0 21 21'||!css.animationName.includes('sparkleFade')||css.animationDuration!=='0.8s'||css.animationIterationCount!=='infinite')throw Error('unexpected SVG geometry/animation '+JSON.stringify(geometry))
  // Production scoped CSS identifiers are content-hashed. Compare the actual keyframe declarations instead.
  const animation=nodes[0].getAnimations().find(a=>a.animationName===css.animationName);if(!animation)throw Error('missing live sparkle animation')
  geometry[3]=animation.effect.getKeyframes().map(k=>[k.offset,k.opacity,k.transform,k.easing])
  const events=[],records=[],outputs=[];let quiet=0,quietWrites=0,changeWrites=0,mutations=0
  const ob=new MutationObserver(v=>mutations+=v.length);ob.observe(span,{attributes:true,subtree:true,childList:true})
  for(let tick=1;tick<=180;tick++){
   const replaced=[]
   for(let i=0;i<18;i++){if(oracle[i].life<=0){oracle[i]=generate();replaced.push(i)}else oracle[i].life-=.1}
   const before=probe.count;r.tick();await Promise.resolve();await Promise.resolve()
   const writes=probe.count-before,newNodes=observe(),diff=newNodes.map((n,i)=>n===nodes[i]?-1:i).filter(i=>i!==-1)
   eq(diff,replaced,'replacement slots tick '+tick);eq(r.calls,expectedCalls,'draws tick '+tick);eq(newNodes.map(view),oracle.map(x=>x.view),'styles tick '+tick);eq(span.textContent,text,'label')
   if(replaced.length){events.push([tick,...replaced]);outputs.push(newNodes.map(view));changeWrites+=writes}else{quiet++;quietWrites+=writes}
   records.push(writes);nodes=newNodes
  }
  ob.disconnect()
  eq([quiet,events.length,r.calls],[159,21,240],'seeded cadence');eq(changeWrites,756,'visible replacement style writes');eq(mutations,44,'actual observed subtree changes');
  if(after ? quietWrites!==0 : quietWrites!==quiet*36)throw Error('unexpected no-replacement CSS writes '+quietWrites+'/'+quiet)
  return {events,outputs,records,quiet,quietWrites,changeWrites,mutations,geometry,text,calls:r.calls}
 },{index,after})
 const out={events:hash(row.events),styles:hash(row.outputs),geometry:hash(row.geometry),text:row.text,calls:row.calls,quiet:row.quiet,replacements:row.events.flatMap(a=>a.slice(1)).length,updates:row.events.length,quietWrites:row.quietWrites,changeWrites:row.changeWrites,mutations:row.mutations}
 await p.evaluate(i=>window.spProbe.rows[i].held=false,index);await p.waitForFunction(i=>window.spProbe.rows[i].actual>=3,index);await p.evaluate(i=>window.spProbe.rows[i].held=true,index)
 console.log(JSON.stringify({mode,label,...out}));return out
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
 try{
 const result={}
 const guest=await open(b,'GUEST','/auth/forgot-password')
 try{
  result.auth=await audit(guest.p,'auth-forgot-password',0)
  await guest.p.locator('nav button[title="返回首页"]').click();await guest.p.waitForURL(origin+'/');await guest.p.waitForFunction(()=>window.spProbe.rows[0].cleared)
  result.home=await audit(guest.p,'public-home',1)
  await guest.p.locator('.heroCtaBtn').first().click();await guest.p.waitForURL('**/auth/login');await guest.p.waitForFunction(()=>window.spProbe.rows[1].cleared)
  result.login=await audit(guest.p,'login-remount',2)
  const old=await guest.p.evaluate(()=>window.spProbe.rows.slice(0,2).map(r=>[r.calls,r.actual,r.cleared]));await guest.p.waitForTimeout(350)
  assert.deepEqual(await guest.p.evaluate(()=>window.spProbe.rows.slice(0,2).map(r=>[r.calls,r.actual,r.cleared])),old)
  assert.deepEqual(guest.reads,[])
 }finally{await guest.stop()}
 for(const role of ['STUDENT','TEACHER','ADMIN']){
  const s=await open(b,role,'/'+role.toLowerCase()+'/help')
  try{await s.p.getByRole('heading',{name:'Find answers first then use the right path'}).waitFor();result[role]=await audit(s.p,role,0);assert(s.reads.includes('/api/users/profile'))}finally{await s.stop()}
 }
 if(after){const before=JSON.parse(fs.readFileSync(report));for(const k of Object.keys(result))for(const f of ['events','styles','geometry','text','calls','quiet','replacements','updates'])assert.deepEqual(result[k][f],before[k][f],k+' '+f)}
 else fs.writeFileSync(report,JSON.stringify(result))
 console.log('PASS all 6 compiled layouts, controlled lifetimes and real native intervals')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
