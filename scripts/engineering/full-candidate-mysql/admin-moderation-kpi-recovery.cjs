// node admin-moderation-kpi-recovery.cjs DIST before|after [--smoke]
// Local synthetic GETs only. Never deliver a write or contact an external origin.
const assert = require('node:assert/strict'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist=path.resolve(process.argv[2]), after=process.argv[3]==='after', origin='http://127.0.0.1:39647'
assert(['before','after'].includes(process.argv[3]))
async function run(browser, scenario) {
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
 const counts=[], lists=[], writes=[], errors=[]
 const labels=['帖子总数','评论总数','待处理草稿','已屏蔽内容']
 const keys=['posts:all','comments:all','posts:draft','posts:deleted','comments:deleted']
 let phase=0, held
 try {
  p.setDefaultTimeout(10000)
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async route=>{
   const req=route.request(), u=new URL(req.url()), k=u.pathname, q=u.searchParams
   if(req.method()!=='GET'){writes.push(req.method()+' '+k);return route.abort()}
   if(u.origin!==origin)return route.abort()
   if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
    return f.startsWith(dist+path.sep)?route.fulfill({path:f}):route.abort()
   }
   const ok=data=>route.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/community/posts'||k==='/api/admin/community/comments'){
    if(q.get('size')==='1'){
     const key=k.split('/').pop()+':'+(q.get('status')||'all');counts.push([key,Object.fromEntries(q)])
     if(key==='comments:deleted' && scenario==='delayed'){held=route;return}
     if(scenario==='partial'){
      if(key==='posts:all' && phase===0)return route.fulfill({status:503,json:{message:'Synthetic failed count'}})
      if(key==='comments:deleted' && phase<2)return ok({items:[],total:null})
     }
     return ok({items:[],total:scenario==='zero'?0:({'posts:all':42,'comments:all':'7','posts:draft':0,'posts:deleted':3,'comments:deleted':2})[key]})
    }
    lists.push(k+u.search)
    return ok({items:[{id:31,title:'Fixture list row',content:'Fixture list row',status:'published',authorId:12}],total:1,totalPages:1})
   }
   return ok(k.startsWith('/api/admin/')?{items:[],total:0}:k.includes('unread-count')?0:[])
  })
  await p.goto(origin+'/admin/moderation?tab=posts',{waitUntil:'domcontentloaded'})
  const main=p.getByRole('main'), cards=main.locator('div.grid').first().locator(':scope > *')
  const row=main.getByText('Fixture list row',{exact:true}).first(), retry=main.getByRole('alert').getByRole('button',{name:'重试',exact:true})
  await row.waitFor()
  for(let i=0;i<100&&counts.length<5;i++) await p.waitForTimeout(30)
  assert.deepEqual(counts.map(x=>x[0]).sort(),[...keys].sort());assert.equal(lists.length,1)
  for(const [key,q] of counts){assert.equal(q.page,'1');assert.equal(q.size,'1');assert.equal(q.includeDeleted,key==='posts:draft'?'false':'true')}
  const check=async vals=>{
   for(let i=0;i<4;i++){await cards.nth(i).getByText(labels[i],{exact:true}).waitFor();await cards.nth(i).getByText(vals[i],{exact:true}).waitFor()}
  }
  if(scenario==='partial'){
   if(after){
    await retry.waitFor();await check(['—','7','0','—'])
    phase=1;await retry.click();await check(['42','7','0','—']);await retry.waitFor()
    assert.deepEqual(counts.slice(5).map(x=>x[0]).sort(),['comments:deleted','posts:all'])
    phase=2;await retry.click();await check(['42','7','0','5']);assert.deepEqual(counts.slice(7).map(x=>x[0]),['comments:deleted'])
    await retry.waitFor({state:'detached'})
   }else{await p.waitForLoadState('networkidle');await check(['0','0','0','0']);assert.equal(await retry.count(),0)}
  }else if(scenario==='delayed'){
   await check(after?['42','7','0','—']:['0','0','0','0'])
   assert.equal(await retry.count(),0);await held.fulfill({json:{code:200,data:{items:[],total:2}}})
   await check(['42','7','0','5'])
  }else{
   await p.waitForLoadState('networkidle');await check(['0','0','0','0']);assert.equal(await retry.count(),0)
  }
  assert.equal(lists.length,1);await row.waitFor();assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
  console.log('PASS',process.argv[3],scenario,JSON.stringify({counts:counts.map(x=>x[0]),lists,writes,errors}))
 }finally{await p.close()}
}
;(async()=>{
 const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({executablePath:exe||await bin.executablePath(),args:bin?.args,headless:true})
 try{for(const s of process.argv.includes('--smoke')?['partial']:['partial','delayed','zero'])await run(b,s)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
