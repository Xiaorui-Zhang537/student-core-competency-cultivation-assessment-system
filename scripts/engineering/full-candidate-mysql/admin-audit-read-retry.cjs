// Usage: node admin-audit-read-retry.cjs DIST before|after
// Intercepted loopback fixture with empty messages/turns and synthetic titles.
// No audio resources, model requests, exports, writes, or live services.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],origin='http://127.0.0.1:39675'
assert.ok(['before','after'].includes(mode))
async function check(b,tab,failure){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
 const list=tab==='ai'?'/api/admin/ai/conversations':'/api/admin/ai/voice/sessions',
   detail=list+'/501/'+(tab==='ai'?'messages':'turns'), quota='/api/admin/ai/quotas'
 const entry='/admin/audit/42?tab='+tab+'&q=fixture', seen=[],bad=[],errors=[]
 const marker='Fixture '+tab+' metadata'
 let stage='initial'
 try{
  p.setDefaultTimeout(10000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message))
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'||req.resourceType()==='media'){bad.push(req.method()+':'+k);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
    return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()
   }
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k.startsWith('/api/admin/ai/')){
    if (![quota,list,detail].includes(k)){bad.push(k);return r.abort()}
    seen.push({k,q:Object.fromEntries(u.searchParams)})
    if(k==={quota,list,detail}[failure]&&stage!=='healthy')return r.fulfill({status:503,json:{message:'Synthetic '+stage+' failure'}})
    if(k===quota)return ok({})
    return ok({items:k===list?[{id:501,title:marker}]:[],total:k===list?1:0,page:1,totalPages:1})
   }
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  await p.goto(origin+entry,{waitUntil:'networkidle'})
  const main=p.getByRole('main'), alert=main.getByRole('alert'),retry=alert.getByRole('button',{name:'重试',exact:true})
  const one=failure==='list'?[quota,list]:[quota,list,detail]
  assert.deepEqual(seen.map(x=>x.k),one)
  if(failure==='quota'){
   await main.getByText('Synthetic initial failure',{exact:true}).waitFor()
   await main.locator('aside').getByText(marker,{exact:true}).waitFor()
   assert.equal(await alert.count(),0)
  }else{
   await alert.getByText('Synthetic initial failure',{exact:true}).waitFor()
   if(mode==='before')assert.equal(await retry.count(),0)
   else{
    stage='repeat';await retry.click();await alert.getByText('Synthetic repeat failure',{exact:true}).waitFor()
    assert.deepEqual(seen.map(x=>x.k),[...one,...one])
    stage='healthy';await retry.click()
    await main.locator('aside').getByText(marker,{exact:true}).waitFor();await alert.waitFor({state:'detached'})
    assert.deepEqual(seen.map(x=>x.k),[...one,...one,quota,list,detail])
   }
  }
  for(const {k,q} of seen){
   const args={studentId:'42'};if(k!==quota)Object.assign(args,{page:'1',size:'50'});if(k===list)args.q='fixture'
   assert.deepEqual(q,args)
  }
  assert.equal(p.url(),origin+entry);assert.deepEqual(bad,[]);assert.deepEqual(errors,[])
  console.log('PASS',mode,tab,failure,seen.map(x=>x.k).join(','))
 }finally{await p.close()}
}
;(async()=>{const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({executablePath:exe||await bin.executablePath(),args:bin?.args,headless:true})
 try{for(const tab of ['ai','voice'])for(const failure of ['list','detail','quota'])await check(b,tab,failure)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
