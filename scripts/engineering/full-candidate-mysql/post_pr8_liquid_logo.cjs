// Native RAF samples from real production builds and role layouts. No external calls; synthetic GETs only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode,report]=process.argv.slice(2),after=mode==='after',dist=path.resolve(bundle),origin='http://127.0.0.1:39149'
assert(['before','after'].includes(mode)&&report)
const N=210,logo='svg:has(filter[id^="liquidFilter-"])'
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex')
const expected=(()=>{let t=0;const r=[];for(let i=0;i<N;i++){t+=.016;r.push([String(Number((.012+Math.sin(t*1.4)*.006).toFixed(4))),String(2+Math.floor((Math.sin(t)+1)*2))])}return r})()
const changed=expected.reduce((n,v,i)=>n.map((x,j)=>x+Number(v[j]!==(i?expected[i-1][j]:['0.012','2'][j]))),[0,0])
async function open(b,role,route){
 const p=await b.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',colorScheme:'light',serviceWorkers:'block'})
 const errors=[],denied=[],reads=[]
 p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(30000)
 await p.addInitScript(({role,N})=>{
  localStorage.setItem('locale','en-US');localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none')
  if(role!=='GUEST')localStorage.setItem('token','fixture-logo-token')
  window.EventSource=class{static OPEN=1;readyState=1;addEventListener(){}removeEventListener(){}close(){}}
  const native=window.requestAnimationFrame.bind(window), selector='filter[id^="liquidFilter-"] feTurbulence', instances=[]
  window.logoProbe={instances}
  const seen=new WeakSet()
  const read=e=>['baseFrequency','seed'].map(k=>e.getAttribute(k))
  const properties=e=>{
   const svg=e.closest('svg'),filter=e.parentElement,clip=svg.querySelector('clipPath'),g=svg.querySelector('g'),img=svg.querySelector('image'),d=filter.querySelector('feDisplacementMap'),rect=clip.querySelector('rect')
   const attr=(x,ks)=>ks.map(k=>x.getAttribute(k))
   return {svg:attr(svg,['width','height','viewBox','xmlns']),filter:attr(filter,['x','y','width','height']),turb:attr(e,['type','numOctaves','result']),displace:attr(d,['scale','in','in2','xChannelSelector','yChannelSelector']),clip:attr(rect,['x','y','width','height','rx','ry']),image:attr(img,['href','x','y','width','height','preserveAspectRatio']),filterRef:g.getAttribute('filter')==='url(#'+filter.id+')',clipRef:g.getAttribute('clip-path')==='url(#'+clip.id+')'}
  }
  function discover(){
   for(const e of document.querySelectorAll(selector)){
    if(seen.has(e))continue;seen.add(e)
    const row={el:e,initial:read(e),props:properties(e),writes:[0,0],unchanged:[0,0],mutations:[0,0],samples:[],initialAt:performance.now(),final:null}
    instances.push(row)
    const set=e.setAttribute
    e.setAttribute=function(k,v){const j=['baseFrequency','seed'].indexOf(k);if(j>=0){row.writes[j]++;if(e.getAttribute(k)===String(v))row.unchanged[j]++}return set.call(this,k,v)}
    const obs=new MutationObserver(recs=>{for(const r of recs){const j=['baseFrequency','seed'].indexOf(r.attributeName);if(j>=0)row.mutations[j]++}})
    obs.observe(e,{attributes:true})
    // Route transitions may queue onMounted after discovery. Ignore just the initial static sample
    // until the first native tick; all later samples are consecutive display-frame intervals.
    function sample(){
     if(!e.isConnected){row.retired=true;return}
     const v=read(e)
     if(row.samples.length===0&&v[0]===row.initial[0]&&v[1]===row.initial[1]){native(sample);return}
     row.samples.push(v)
     if(row.samples.length<N)native(sample)
     else row.final={writes:[...row.writes],unchanged:[...row.unchanged],mutations:[...row.mutations],props:properties(e),values:read(e)}
    }
    native(sample)
   }
  }
  const m=new MutationObserver(discover);m.observe(document,{childList:true,subtree:true})
 },{role,N})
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
 await p.goto(origin+route,{waitUntil:'domcontentloaded',timeout:80000});await p.locator(logo).waitFor()
 assert.equal(new URL(p.url()).pathname,route)
 return {p,reads,async stop(){await p.close();assert.deepEqual(denied,[]);assert.deepEqual(errors,[])}}
}
async function audit(p,label,idx=0){
 await p.waitForFunction(i=>window.logoProbe.instances[i]?.final,idx,{timeout:150000})
 const row=await p.evaluate(i=>{
  const {initial,props,samples,final}=window.logoProbe.instances[i];return {initial,props,samples,final}
 },idx)
 assert.deepEqual(row.initial,['0.012','2'],label+' initial')
 assert.deepEqual(row.samples,expected,label+' exact native frame series')
 assert.deepEqual(row.final.values,expected.at(-1))
 assert.deepEqual(row.props,row.final.props)
 assert.deepEqual(row.props.svg,['36','36','0 0 64 64','http://www.w3.org/2000/svg'])
 assert.deepEqual(row.props.filter,['-20%','-20%','140%','140%'])
 assert.deepEqual(row.props.turb,['fractalNoise','1','noise'])
 assert.deepEqual(row.props.displace,['12','SourceGraphic','noise','R','G'])
 assert.deepEqual(row.props.clip,['0','0','64','64','14','14'])
 assert.deepEqual(row.props.image,['/brand/logo.png','0','0','64','64','xMidYMid slice'])
 assert(row.props.filterRef&&row.props.clipRef)
 const writes=after?changed:[N+changed[0],N]
 assert.deepEqual(row.final.writes,writes,label+' write calls')
 assert.deepEqual(row.final.mutations,writes,label+' independently observed mutations')
 assert.deepEqual(row.final.unchanged,after?[0,0]:[N,N-changed[1]],label+' redundant writes')
 // Capture the actual normal live SVG, not a separately rendered mock. It should be visibly nonblank.
 const shot=await p.locator(logo).screenshot({timeout:30000})
 const rendered=await p.evaluate(async data=>{
  const i=new Image();i.src='data:image/png;base64,'+data;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height
  const cx=c.getContext('2d');cx.drawImage(i,0,0);const a=cx.getImageData(0,0,c.width,c.height).data,s=new Set()
  for(let j=0;j<a.length;j+=4)s.add(a.slice(j,j+4).join(','))
  return {w:c.width,h:c.height,colors:s.size}
 },shot.toString('base64'))
 assert(rendered.w>=32&&rendered.h>=32&&rendered.colors>10,label+' raster '+JSON.stringify(rendered))
 const sequence=hash(row.samples),out={sequence,props:row.props,initial:row.initial,writes,unchanged:row.final.unchanged,mutations:row.final.mutations,rendered}
 console.log(JSON.stringify({mode,label,N,...out}));return out
}
async function frames(p,n){await p.evaluate(n=>new Promise(r=>{function step(){if(--n===0)r();else requestAnimationFrame(step)}requestAnimationFrame(step)}),n)}
async function retired(p,i){
 const a=await p.evaluate(i=>{const r=window.logoProbe.instances[i];return {connected:r.el.isConnected,writes:r.writes,mutations:r.mutations}},i)
 assert.equal(a.connected,false)
 await frames(p,12)
 assert.deepEqual(await p.evaluate(i=>{const r=window.logoProbe.instances[i];return {connected:r.el.isConnected,writes:r.writes,mutations:r.mutations}},i),a)
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
 try{
  const out={}
  // Forgot-password -> Home -> Login is a same-document SPA round trip.
  // Login -> Home deliberately hard reloads (router.afterEach), so do not claim it is an SPA remount.
  const guest=await open(b,'GUEST','/auth/forgot-password')
  try{
   out.auth=await audit(guest.p,'auth-forgot-password')
   await guest.p.locator('nav button[title="返回首页"]').click();await guest.p.waitForURL(origin+'/')
   await guest.p.waitForFunction(()=>document.querySelector('#overview')&&window.logoProbe.instances.length===2)
   out.home=await audit(guest.p,'home',1);await retired(guest.p,0)
   await guest.p.locator('.heroCtaBtn').first().click();await guest.p.waitForURL('**/auth/login')
   await guest.p.waitForFunction(()=>!document.querySelector('#overview')&&window.logoProbe.instances.length===3)
   out.reentry=await audit(guest.p,'auth-login-remount',2);await retired(guest.p,1)
   assert.deepEqual(guest.reads,[])
  }finally{await guest.stop()}
  for(const role of ['STUDENT','TEACHER','ADMIN']){
   const s=await open(b,role,'/'+role.toLowerCase()+'/help')
   try{await s.p.getByRole('heading',{name:'Find answers first then use the right path'}).waitFor();out[role]=await audit(s.p,role);assert(s.reads.includes('/api/users/profile'))}finally{await s.stop()}
  }
  if(after){
   const before=JSON.parse(fs.readFileSync(report));for(const k of Object.keys(out)){assert.equal(out[k].sequence,before[k].sequence);assert.deepEqual(out[k].props,before[k].props);assert.deepEqual(out[k].initial,before[k].initial);assert.deepEqual([out[k].rendered.w,out[k].rendered.h],[before[k].rendered.w,before[k].rendered.h])}
  }else fs.writeFileSync(report,JSON.stringify(out))
  console.log('PASS exact sequences/native rendering across six real layout instances, old instances silent after SPA navigation')
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
