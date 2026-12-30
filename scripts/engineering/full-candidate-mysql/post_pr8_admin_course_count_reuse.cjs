// Exact compiled admin course route; normal synthetic GETs only.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]), mode=process.argv[3], after=mode==='after'
assert(['before','after'].includes(mode))
const host='http://127.0.0.1:31516', endpoint='/api/admin/courses'
const vals={'':57,draft:12,published:38,archived:7}
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise}}
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
 const reads=[],errors=[],writes=[],oldSeen=gate(),oldReply=gate()
 let listAttempts=0
 try{
  p.setDefaultTimeout(16000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}};const now=Date.now;window.clockOffset=0;Date.now=()=>now()+window.clockOffset})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,s=u.searchParams
   if(req.method()!=='GET'){writes.push(req.method()+k);return r.abort()}
   if(u.origin!==host)return r.abort()
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:14,role:'ADMIN',username:'Fixture'})
   if(k!==endpoint)return ok(/unread.*count/i.test(k)?0:[])
   const q=s.get('query')||'',st=s.get('status')||'',diff=s.get('difficulty')||'',pg=Number(s.get('page')),size=Number(s.get('size'))
   reads.push({q,st,diff,pg,size})
   const total=scenario==='zero'?0:vals[st]+(q==='Latest'?10:0)
   if(size===1){assert.equal(pg,1);return ok({items:[],total})}
   if(size===20)++listAttempts
   if(scenario==='failed'&&size===20&&listAttempts===1)return r.fulfill({status:503,json:{message:'fixture failed'}})
   if(scenario==='race'&&q==='Old'){oldSeen.resolve();await oldReply.promise}
   let raw=scenario==='malformed'?null:scenario==='string'?String(total):total
   return ok({items:total?[{id:14,title:[q||'Initial',st||'all',diff||'any',pg].join(':'),status:st||'published'}]:[],total:raw,totalPages:Math.max(1,Math.ceil(total/size))})
  })
  const main=p.getByRole('main'), cardSelector='main .glass-interactive .text-3xl'
  const expectVals=expected=>p.waitForFunction(({selector,expected})=>JSON.stringify([...document.querySelectorAll(selector)].map(el=>el.textContent.trim()))===JSON.stringify(expected.map(String)),{selector:cardSelector,expected})
  const row=t=>main.getByText(t,{exact:true}).waitFor()
  const choose=async(n,i)=>{await main.locator('button.ui-pill--select').nth(n).click();await p.locator('.ui-popover-menu button').nth(i).click()}
  const search=q=>main.getByPlaceholder('搜索',{exact:true}).fill(q)
  const counts=(q,st,diff)=>reads.filter(r=>r.q===q&&r.diff===diff&&r.size===1).map(r=>r.st).sort()
  const all=['','draft','published','archived'].sort()
  const expire=()=>p.evaluate(()=>{window.clockOffset+=15000})
  await p.goto(host+'/admin/courses',{waitUntil:'domcontentloaded'})
  if(scenario==='failed'){
   await main.getByRole('alert').waitFor();assert.equal(reads.filter(r=>r.size===1).length,0)
   await main.getByRole('alert').getByRole('button',{name:'重试'}).click()
  }
  await expectVals(scenario==='zero'?[0,0,0,0]:[57,12,38,7])
  if(scenario==='malformed')assert.deepEqual(counts('','',''),all)
  else assert.deepEqual(counts('','',''),after?all.filter(k=>k!==''):all)
  if(scenario==='normal'){
   await expire();await choose(0,2);await row('Initial:published:any:1');await expectVals([57,12,38,7])
   const mark=reads.length;await choose(1,2);await row('Initial:published:intermediate:1');await expectVals([57,12,38,7])
   assert.deepEqual(reads.slice(mark).filter(r=>r.size===1).map(r=>r.st).sort(),after?all.filter(k=>k!=='published'):all)
   assert(reads.slice(mark).every(r=>r.diff==='intermediate'))
   await expire();const pageMark=reads.length
   await main.locator('.pg-btn').nth(2).click();await row('Initial:published:intermediate:2');await expectVals([57,12,38,7])
   assert.deepEqual(reads.slice(pageMark).filter(r=>r.size===1).map(r=>r.st).sort(),after?all.filter(k=>k!=='published'):all)
   await search('Latest');await row('Latest:published:intermediate:1');await expectVals([67,22,48,17])
   assert.deepEqual(counts('Latest','published','intermediate'),after?all.filter(k=>k!=='published'):all)
  }
  if(scenario==='race'){
   await search('Old');await oldSeen.promise;await search('Latest');await row('Latest:all:any:1');await expectVals([67,22,48,17]);oldReply.resolve()
   await p.waitForLoadState('networkidle');await expectVals([67,22,48,17])
   assert.deepEqual(counts('Old','',''),[])
   assert.deepEqual(counts('Latest','',''),after?all.filter(k=>k!==''):all)
  }
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
  console.log('PASS',mode,scenario,JSON.stringify({firstScopeCountGets:counts('','','').length,gets:reads.length,nonGET:writes.length}))
 }catch(e){console.error('reads',scenario,reads);throw e}finally{oldReply.resolve();await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const s of ['normal','string','zero','malformed','failed','race'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
