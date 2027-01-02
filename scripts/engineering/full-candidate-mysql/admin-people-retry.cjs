// Run: node admin-people-retry.cjs DIST before|after
// Chromium, isolated profile per case, intercepted loopback GETs only.
const assert=require('node:assert/strict'), path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],origin='http://127.0.0.1:39673'
assert.ok(['before','after'].includes(mode))
async function run(b,scenario) {
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
 const errors=[],writes=[],reads=[],targetReads=[]
 const table=['users','students','teachers'].includes(scenario)
 const tab=table?scenario:'teachers',role=tab==='users'?'':tab.slice(0,-1)
 const entry=scenario==='detail'?'/admin/teachers/42':'/admin/people?tab='+tab+'&q=project&status=active'
 let stage='initial'
 try {
  p.setDefaultTimeout(10000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message))
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,q=u.searchParams
   if(req.method()!=='GET'){writes.push([req.method(),k]);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
    return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()
   }
   const size=q.get('size'),currentRole=q.get('role')||''
   const target=scenario==='detail'?k==='/api/admin/people/teachers/42':k==='/api/admin/users'&&(
    table?size==='20'&&currentRole===role&&q.get('page')==='2':size==='1'&&q.get('status')==='disabled')
   reads.push(k+u.search)
   if(target){
    targetReads.push(k+u.search)
    if(stage!=='healthy')return r.fulfill({status:503,json:{message:'Synthetic '+stage+' failure'}})
   }
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/users'){
    if(size==='1')return ok({items:[],total:q.get('status')==='disabled'?8:40,totalPages:40})
    return ok({items:[{id:42,username:'Fixture '+(currentRole||'user')+' page '+q.get('page'),role:currentRole||'student',status:'active'}],total:40,totalPages:2})
   }
   if(k==='/api/admin/people/teachers/42')return ok({teacher:{id:42,username:'Fixture teacher detail',email:'fixture@example.invalid'},courses:3,assignments:5,activeEnrollments:7})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  await p.goto(origin+entry,{waitUntil:'networkidle'})
  const main=p.getByRole('main')
  if(table){
   await main.getByText('Fixture '+(role||'user')+' page 1',{exact:true}).waitFor()
   await main.locator('button[title="下一页"]:visible').click()
  }
  const alert=main.getByRole('alert'),button=alert.getByRole('button',{name:'重试',exact:true})
  await alert.getByText('Synthetic initial failure',{exact:true}).waitFor()
  assert.equal(targetReads.length,1)
  const key=targetReads[0]
  if(table){
   const q=new URL(origin+key).searchParams
   assert.equal(q.get('keyword'),'project');assert.equal(q.get('status'),'active')
  }
  if(mode==='before')assert.equal(await button.count(),0)
  else{
   stage='repeat';await button.click();await alert.getByText('Synthetic repeat failure',{exact:true}).waitFor()
   assert.deepEqual(targetReads,[key,key]);stage='healthy';await button.click()
   const marker=scenario==='detail'?'fixture@example.invalid':'Fixture '+(role||'user')+' page '+(table?'2':'1')
   await main.getByText(marker,{exact:true}).waitFor()
   await alert.waitFor({state:'detached'})
   assert.deepEqual(targetReads,[key,key,key])
   if(table)assert.equal(await main.locator('.pg-current:visible').innerText(),'2')
   if(scenario==='kpi')await main.getByText('8',{exact:true}).waitFor()
  }
  assert.equal(p.url(),origin+entry); assert.deepEqual(writes,[]); assert.deepEqual(errors,[])
  console.log('PASS',mode,scenario,targetReads.join(' '),'apiReads='+reads.length)
 }finally{await p.close()}
}
;(async()=>{const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({executablePath:exe||await bin.executablePath(),args:bin?.args,headless:true})
 try{for(const s of ['detail','users','students','teachers','kpi'])await run(b,s)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
