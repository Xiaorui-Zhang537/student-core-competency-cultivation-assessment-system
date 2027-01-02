// Normal UI with synthetic GET fixtures. Raw file lengths and independent gzip sizes are not timings.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode,reportFile]=process.argv.slice(2),dist=path.resolve(bundle),origin='http://127.0.0.1:39391'
assert(['before','after'].includes(mode)&&reportFile)
const digest=s=>crypto.createHash('sha256').update(s).digest('hex')
async function measure(browser,role,input,expected){
 const route=role==='GUEST'?'/auth/forgot-password':'/'+role.toLowerCase()+'/help'
 const p=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce',serviceWorkers:'block'})
 try{
 const assets=new Set(),reads=[],writes=[],errors=[],foreign=[]
 p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(12000)
 await p.addInitScript(({role,input})=>{
  if(role!=='GUEST')localStorage.setItem('token','synthetic-language-token')
  if(input!==null)localStorage.setItem('locale',input)
  localStorage.setItem('themeName','retro')
  window.EventSource=class {static OPEN=1;readyState=1;addEventListener(){}removeEventListener(){}close(){}}
 },{role,input})
 await p.routeWebSocket('**/*',s=>s.close())
 await p.route('**/*',r=>{
  const q=r.request(),u=new URL(q.url()),k=u.pathname
  if(u.origin!==origin){foreign.push(u.origin);return r.abort()}
  if(q.method()!=='GET'){writes.push(k);return r.abort()}
  if(k.startsWith('/api/')){
   reads.push(k)
   const data=k==='/api/users/profile'?{id:24,role,username:'Fixture'}:
    k.endsWith('/paged')||/\/api\/(?:chat\/conversations\/my|notifications\/my|chat\/messages)$/.test(k)?{items:[],total:0}:/unread.*count/i.test(k)?0:[]
   return r.fulfill({json:{code:200,data}})
  }
  if(q.frame()===p.mainFrame()&&/\.(?:js|css)$/.test(k))assets.add(k)
  const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(file.startsWith(dist+path.sep))
  return r.fulfill({path:file}).catch(()=>r.abort())
 })
 await p.goto(origin+route,{waitUntil:'networkidle'})
 assert.equal(new URL(p.url()).pathname,route)
 if(role==='GUEST')await p.locator('form input[type=email]').waitFor()
 else {await p.getByRole('heading',{name:expected==='en-US'?'Find answers first then use the right path':'先定位答案 再进入正确入口'}).waitFor();assert(reads.includes('/api/users/profile'))}
 const lang=p.locator('button[title="Language"],button[title="语言"]').filter({visible:true}).first()
 const snapshot=async code=>{
  await p.waitForFunction(code=>localStorage.getItem('locale')===code,code)
  assert.equal((await lang.innerText()).trim(),code==='en-US'?'EN':'中文')
  const result=await p.evaluate(code=>{
   const app=document.querySelector('#app').__vue_app__
   const composer=Reflect.ownKeys(app._context.provides).map(k=>app._context.provides[k]).find(x=>x?.global?.getLocaleMessage)?.global
   if(!composer)throw Error('Vue I18n not found')
   const raw=composer.getLocaleMessage(code);const canon=JSON.stringify(raw)
   if(canon!==JSON.stringify(composer.getLocaleMessage(code.slice(0,2))))throw Error('Alias dictionary differs')
   let leaves=0;const walk=v=>{if(typeof v==='object'&&v)Object.values(v).forEach(walk);else leaves++};walk(raw)
   return {canon,leaves,keys:Object.keys(raw).sort(),fallback:composer.fallbackLocale.value,title:composer.t('app.language.title')}
  },code)
  assert(result.leaves>1200);assert.equal(result.fallback,'zh-CN');assert.equal(result.title,code==='en-US'?'Language':'语言')
  return {dictionary:digest(result.canon),leaves:result.leaves,keys:result.keys,button:result.title,fallback:result.fallback}
 }
 const fallbackProbe=()=>p.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$t('admin.courses.contents'))
 const coldFallback=await fallbackProbe()
 const cold=await snapshot(expected),files=Array.from(assets).map(k=>fs.readFileSync(path.join(dist,k)))
 const bytes=files.reduce((s,b)=>s+b.length,0),gzip=files.reduce((s,b)=>s+zlib.gzipSync(b).length,0),readSet=reads.slice().sort()
 const other=expected==='en-US'?'zh-CN':'en-US'
 async function pick(code){
  await lang.click()
  await p.getByRole('button',{name:code==='en-US'?/^English/:/^中文（简体）/}).click()
  return snapshot(code)
 }
 const switched=await pick(other),switchFallback=await fallbackProbe(),roundtrip=await pick(expected),roundFallback=await fallbackProbe()
 assert.equal(coldFallback,expected==='en-US'?'admin.courses.contents':'目录');assert.equal(switchFallback,'目录');assert.equal(roundFallback,'目录')
 assert.deepEqual(roundtrip,cold);assert.equal(files.length,assets.size,'switch must not add a JS/CSS fetch')
 assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.deepEqual(foreign,[])
 return {files:files.length,bytes,gzip,readSet,cold,switched,fallbacks:[coldFallback,switchFallback,roundFallback]}
 }finally{await p.close()}
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage'],headless:true})
 const out={},prior=mode==='after'?JSON.parse(fs.readFileSync(reportFile)):null
 try{
  for(const [role,inputs] of [['GUEST',['zh','en','invalid',null]],['STUDENT',['en-US','zh-cn']],['TEACHER',['en-us','zh-CN']],['ADMIN',['zh','en-US']]]){
   for(const input of inputs){
    const key=role+':'+input,expected=input?.startsWith('en')?'en-US':'zh-CN',cur=await measure(b,role,input,expected)
    out[key]=cur
    if(prior){
     const {bytes,gzip,...other}=cur,{bytes:oldBytes,gzip:oldGzip,...oldOther}=prior[key]
     assert.deepEqual(other,oldOther,key);assert(oldBytes>bytes+1000&&oldGzip>gzip+100,key+' non-trivial asset savings')
    }
    console.log(JSON.stringify({key,mode,files:cur.files,raw:cur.bytes,gzip:cur.gzip,reads:cur.readSet,initial:cur.cold.dictionary,switched:cur.switched.dictionary,keys:[cur.cold.leaves,cur.switched.leaves]}))
   }
  }
  if(!prior)fs.writeFileSync(reportFile,JSON.stringify(out))
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
