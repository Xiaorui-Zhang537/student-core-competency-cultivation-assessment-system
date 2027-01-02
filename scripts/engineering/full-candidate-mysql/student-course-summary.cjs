// Usage: node student-course-summary.cjs DIST before|after
// Isolated Chromium contexts and intercepted GETs only. No service contacted.
const assert=require('node:assert/strict'), path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]), mode=process.argv[3], origin='http://127.0.0.1:39785'
assert.ok(['before','after'].includes(mode))
const marker=41.234567
async function run(b,name,progress,want){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
 const errors=[],bad=[],reads=[]
 try{
  p.setDefaultTimeout(10000)
  await p.addInitScript(marker=>{
   localStorage.setItem('token','fixture');localStorage.setItem('locale','zh-CN')
   window.EventSource=class{addEventListener(){}close(){}}
   window.markerCalls=0
   window.Number=new Proxy(Number,{apply(target,self,args){
    if(args[0]===marker)window.markerCalls++
    return Reflect.apply(target,self,args)
   }})
  },marker)
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url())
   if(req.method()!=='GET'){bad.push(req.method());return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!u.pathname.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html')
    return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()
   }
   const ok=data=>r.fulfill({json:{code:200,data}}), paged=items=>({items,page:1,total:items.length,totalPages:1})
   if(u.pathname==='/api/students/my-courses/paged'){
    if(u.searchParams.get('size')==='1000')return ok(paged([])) // unrelated layout read
    assert.equal(u.searchParams.get('page'),'1');assert.equal(u.searchParams.get('size'),'12');reads.push('own')
    return ok(paged(progress.map((progress,i)=>({id:12+i,title:'Fixture course '+i,progress}))))
   }
   if(u.pathname==='/api/courses'){reads.push('catalog');return ok(paged([]))}
   if(u.pathname==='/api/users/profile')return ok({id:'42',role:'STUDENT',username:'Fixture'})
   return ok(/unread.*count/i.test(u.pathname)?0:[])
  })
  await p.goto(origin+'/student/courses',{waitUntil:'networkidle'})
  const main=p.getByRole('main'), stats=main.locator('.grid').first().locator('.text-3xl.font-bold')
  assert.deepEqual(await stats.allTextContents(),want)
  const calls=await p.evaluate(()=>window.markerCalls)
  if(name==='full'){
   assert.equal(calls,mode==='before'?120:96) // complete page, not just the summary
   await main.getByRole('textbox').fill('no match')
   await main.getByRole('heading',{name:'没有找到课程'}).waitFor()
   assert.deepEqual(await stats.allTextContents(),want)
   assert.equal(await p.evaluate(()=>window.markerCalls),calls)
  }
  assert.deepEqual(reads,['own','catalog']);assert.deepEqual(errors,[]);assert.deepEqual(bad,[])
  console.log('PASS',mode,name,JSON.stringify(want),'marker Number calls='+calls,JSON.stringify(reads))
 }finally{await p.close()}
}
;(async()=>{const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({executablePath:exe||await bin.executablePath(),args:bin?.args,headless:true})
 try{
  await run(b,'full',Array(12).fill(marker),['12','0','41.2%'])
  await run(b,'mixed',[null,0,-5,'98.5','100',100,115,'invalid'],['5','2','51.1%'])
  await run(b,'empty',[],['0','0','0.0%'])
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
