// Standalone diagnostic: no source changes. Synthetic loopback browsing and safe GETs only.
const A=require('node:assert/strict'),path=require('node:path'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),origin='http://127.0.0.1:39878'
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']})
try{for(const role of ['STUDENT','TEACHER']){
 const ctx=await b.newContext({serviceWorkers:'block',reducedMotion:'reduce'}),p=await ctx.newPage(),unexpected=[]
 try{
 await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.EventSource=class{close(){}addEventListener(){}}})
 await p.routeWebSocket('**/*',ws=>ws.close());await p.route('**/*',async rt=>{
   const r=rt.request(),u=new URL(r.url());if(r.method()!=='GET'||u.origin!==origin){unexpected.push(r.method()+' '+u.origin);return rt.abort()}
   if(!u.pathname.startsWith('/api/')){const f=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html');return f.startsWith(dist+path.sep)?rt.fulfill({path:f}):rt.abort()}
   const data=u.pathname==='/api/users/profile'?{id:'32',role,username:'Fixture'}:/unread.*count/i.test(u.pathname)?0:[]
   return rt.fulfill({json:{code:200,data}})
 })
 await p.goto(origin+'/expired-course-bookmark',{waitUntil:'networkidle'});await p.getByRole('heading',{name:'尝试搜索您需要的内容',exact:true}).waitFor()
 A.equal(await p.getByRole('textbox').count(),0);A.equal(await p.locator('glasssearchinput').count(),1);A.equal(await p.getByRole('button',{name:'搜索',exact:true}).isDisabled(),true)
 A.deepEqual(unexpected,[]);console.log('REPRO',role,'404 search: textbox=0; unresolved element=1; disabled search button=true')
 }finally{await ctx.close()}
}}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
