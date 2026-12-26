// Run: node admin-console-moderation-retry.cjs DIST before|after
// Chromium, isolated profile per case, intercepted loopback GETs only.
const assert=require('node:assert/strict'), path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],origin='http://127.0.0.1:39674'
assert.ok(['before','after'].includes(mode))
async function run(b,scenario) {
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
 const errors=[],writes=[],reads=[],targetReads=[]
 const con=scenario==='console', post=scenario==='posts'
 const entry=con?'/admin/console':post?'/admin/moderation?tab=posts':'/admin/moderation?tab=comments&postId=81'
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
   const size=q.get('size')
   const target=con ? k==='/api/admin/dashboard/overview' && q.get('days')==='30'
       : k==='/api/admin/community/'+scenario && size==='20' && (post ? q.get('page')==='2' : q.get('postId')==='81')
   reads.push(k+u.search)
   if(target){
    targetReads.push(k+u.search)
    if(stage!=='healthy')return r.fulfill({status:503,json:{message:'Synthetic '+stage+' failure'}})
   }
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/dashboard/ai-usage-overview')return ok({users:[],summary:{conversationCount:0,messageCount:0,activeUsers:0}})
   if(k==='/api/admin/dashboard/overview')return ok({users:{total:q.get('days')==='30'?4321:1234}})
   if(k==='/api/admin/community/posts'||k==='/api/admin/community/comments'){
    if(size==='1')return ok({items:[],total:4,totalPages:4})
    return ok({items:[{id:45,title:'Fixture post '+q.get('page'),content:'Fixture comment 81',status:'published',authorId:7}],total:40,totalPages:2})
   }
   if(k.startsWith('/api/admin/'))return ok({items:[],total:0})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  await p.goto(origin+entry,{waitUntil:'networkidle'})
  const main=p.getByRole('main')
  if(con){
   await main.getByText('1234',{exact:true}).waitFor()
   await main.locator('button.ui-pill--select').click()
   await p.locator('.ui-popover-menu button').filter({hasText:/30/}).click()
   await main.getByRole('button',{name:'刷新',exact:true}).click()
  }else if(post){
   await main.getByText('Fixture post 1',{exact:true}).waitFor()
   await main.locator('button[title="下一页"]:visible').click()
  }
  const alert=main.getByRole('alert'),button=alert.getByRole('button',{name:'重试',exact:true})
  await alert.getByText('Synthetic initial failure',{exact:true}).waitFor()
  assert.equal(targetReads.length,1)
  const key=targetReads[0]
  if(mode==='before')assert.equal(await button.count(),0)
  else{
   stage='repeat';await button.click();await alert.getByText('Synthetic repeat failure',{exact:true}).waitFor()
   assert.deepEqual(targetReads,[key,key]);stage='healthy';await button.click()
   const marker=con?'4321':post?'Fixture post 2':'Fixture comment 81'
   await main.getByText(marker,{exact:true}).waitFor()
   await alert.waitFor({state:'detached'})
   assert.deepEqual(targetReads,[key,key,key])
   if(post)assert.equal(await main.locator('.pg-current:visible').innerText(),'2')
   if(con)assert.match(await main.locator('button.ui-pill--select').innerText(),/30/)
  }
  assert.equal(p.url(),origin+entry); assert.deepEqual(writes,[]); assert.deepEqual(errors,[])
  console.log('PASS',mode,scenario,targetReads.join(' '),'apiReads='+reads.length)
 }finally{await p.close()}
}
;(async()=>{const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({executablePath:exe||await bin.executablePath(),args:bin?.args,headless:true})
 try{for(const s of ['posts','comments','console'])await run(b,s)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
