// Built Vue course route; synthetic loopback GETs only. No account or real backend.
'use strict'
const assert=require('node:assert/strict'), path=require('node:path'), fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]), mode=process.argv[3], after=mode==='after'
assert(['before','after'].includes(mode))
const host='http://127.0.0.1:31514', endpoint='/api/admin/courses'
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r});return {resolve,promise}}
async function run(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE, headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 try {
  const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'}), reads=[], plans=[], writes=[], errors=[]
  p.setDefaultTimeout(8000)
  function hold(q,st='archived'){
   const seen=deferred(),result=deferred(),done=deferred()
   plans.push({q,st,seen,result,done,used:false})
   return {seen:seen.promise,reply:async data=>{result.resolve(data);await done.promise}}
  }
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture')
   window.EventSource=class{addEventListener(){}close(){}};const now=Date.now;window.clockOffset=0;Date.now=()=>now()+window.clockOffset})
  const expire=()=>p.evaluate(()=>{window.clockOffset+=15000})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname,s=u.searchParams
   if(r.request().method()!=='GET'){writes.push(k);return r.abort()} if(u.origin!==host)return r.abort()
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
    return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:14,role:'ADMIN',username:'Fixture'})
   if(k!==endpoint)return ok(/unread.*count/i.test(k)?0:[])
   const q=s.get('query')||'',st=s.get('status')||'',diff=s.get('difficulty')||'',pg=s.get('page'),size=s.get('size')
   reads.push(k+u.search)
   if(size==='1'){assert.equal(pg,'1')
    const plan=plans.find(h=>!h.used&&h.q===q&&h.st===st)
    if(plan){plan.used=true;plan.seen.resolve();const d=await plan.result.promise
     if(d===503)await r.fulfill({status:503,json:{message:'Synthetic course count unavailable'}});else await ok(d)
     plan.done.resolve();return}
    return ok({items:[],total:({draft:12,published:38,archived:7})[st]??57})
   }
   return ok({items:[{id:14,title:[q||'Initial',st||'all',diff||'any',pg].join(':'),status:st||'published'}],total:({draft:12,published:38,archived:7})[st]??57,totalPages:3})
  })
  const main=p.getByRole('main'), values=main.locator('.glass-interactive .text-3xl'), cards='.glass-interactive .text-3xl'
  const row=title=>main.getByText(title,{exact:true}).waitFor(), search=q=>main.getByPlaceholder('搜索',{exact:true}).fill(q)
  const waitVals=expected=>p.waitForFunction(({cards,expected})=>JSON.stringify([...document.querySelectorAll('main '+cards)].map(el=>el.textContent.trim()))===JSON.stringify(expected),{cards,expected})
  const choose=async(n,i)=>{await main.locator('button.ui-pill--select').nth(n).click();await p.locator('.ui-popover-menu button').nth(i).click()}
  const retry=main.getByRole('button',{name:'重试',exact:true}), okVals=['57','12','38','7']
  await p.goto(host+'/admin/courses',{waitUntil:'domcontentloaded'});await waitVals(okVals)
  await choose(0,2);await row('Initial:published:any:1');await choose(1,2);await row('Initial:published:intermediate:1')
  await search('Pilot');await row('Pilot:published:intermediate:1');await waitVals(okVals)
  await expire();const bad=hold('Pilot'); await main.locator('.pg-btn').nth(2).click();await bad.seen
  await row('Pilot:published:intermediate:2');await bad.reply(503)
  const recovery=[]
  if(after){
   await waitVals(['57','12','38','-']);await retry.waitFor()
   const start=reads.length,zero=hold('Pilot');await retry.evaluate(btn=>{btn.click();btn.click()})
   await zero.seen;await waitVals(['57','12','38','-']);await zero.reply({total:'0'})
   await waitVals(['57','12','38','0']);await row('Pilot:published:intermediate:2')
   assert.equal(await main.locator('.pg-current').innerText(),'2')
   recovery.push(...reads.slice(start));assert.equal(recovery.length,1)
   const q=new URL(host+recovery[0]).searchParams
   assert.deepEqual(Object.fromEntries(q),{page:'1',size:'1',query:'Pilot',difficulty:'intermediate',status:'archived'})
  }else{await waitVals(['-']);assert.equal(await retry.count(),0)}
  // Same query scope returns after B: older A must not overwrite the newer failed request or its cache.
  const first=hold('Loop');await search('Loop');await first.seen;await search('Other');await row('Other:published:intermediate:1');await waitVals(okVals)
  const second=hold('Loop');await search('Loop');await second.seen;await second.reply({})
  if(after){
   await waitVals(['57','12','38','-']);await first.reply({total:99});await p.waitForLoadState('networkidle')
   await waitVals(['57','12','38','-'])
   const invalid=hold('Loop');await retry.click();await invalid.seen;await invalid.reply({total:null});await retry.waitFor()
   const fixed=hold('Loop');await retry.click();await fixed.seen;await fixed.reply({total:5});await waitVals(['57','12','38','5'])
   const n=reads.length;await main.locator('.pg-btn').nth(2).click();await row('Loop:published:intermediate:2');await waitVals(['57','12','38','5'])
   assert.deepEqual(reads.slice(n).map(k=>new URL(host+k).searchParams.get('size')),['20'])
   // Two failed buckets recover without asking for either successful bucket or refreshing the list.
   const d=hold('Pair','draft'),a=hold('Pair');await search('Pair');await Promise.all([d.seen,a.seen]);await Promise.all([d.reply({total:-1}),a.reply(503)])
   await waitVals(['57','-','38','-'])
   const mark=reads.length,d2=hold('Pair','draft'),a2=hold('Pair');await retry.click();await Promise.all([d2.seen,a2.seen])
   await Promise.all([d2.reply({total:0}),a2.reply({total:'2'})]);await waitVals(['57','0','38','2'])
   assert.deepEqual(reads.slice(mark).map(k=>new URL(host+k).searchParams.get('status')).sort(),['archived','draft'])
  }else{await waitVals(['57','12','38','0']);await first.reply({total:99})}
  assert(plans.every(h=>h.used));assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log(JSON.stringify({mode,plannedReads:plans.length,localRecovery:after?recovery:null,nonGET:writes.length,pageErrors:errors.length}))
 }finally{await browser.close()}
}
const timer=setTimeout(()=>{console.error('Course-count fixture exceeded time budget');process.exit(1)},90000)
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(timer))
