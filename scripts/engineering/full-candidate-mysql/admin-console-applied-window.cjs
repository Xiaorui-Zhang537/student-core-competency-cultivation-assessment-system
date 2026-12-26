// Real admin console and its bundled charts; intercepted loopback GETs, no external services.
'use strict'
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]), mode=process.argv[3], origin='http://127.0.0.1:31495'
assert(['before','after'].includes(mode))
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
 const calls=[], errors=[], writes=[];let held, failNext=false
 p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
 await p.routeWebSocket('**/*',ws=>ws.close())
 await p.route('**/*',async r=>{
   const u=new URL(r.request().url()), k=u.pathname,q=u.searchParams
   if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}}), d=+q.get('days')
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k.startsWith('/api/admin/'))calls.push(k+u.search)
   if(k==='/api/admin/dashboard/overview'){
     if(d===7&&!held){held=()=>ok({users:{total:1007}});return}
     if(failNext){failNext=false;return r.fulfill({status:503,json:{message:'Synthetic window error'}})}
     return ok({users:{total:1000+d}})
   }
   if(k==='/api/admin/dashboard/ai-usage-overview')return ok({users:[{userId:12,username:'Window'+d,role:'teacher',messageCount:d}],summary:{messageCount:d}})
   if(k==='/api/admin/analytics/series/overview')return ok({activeUsersDaily:[],newUsersDaily:[],enrollmentsDaily:[]})
   if(k==='/api/admin/dashboard/ability-radar-overview')return ok({dimensions:[]})
   if(k.startsWith('/api/admin/'))return ok({items:[],total:1})
   return ok(/unread.*count/i.test(k)?0:[])
 })
 const root=p.getByRole('main'), picker=root.locator('button.ui-pill--select'), refresh=root.getByRole('button',{name:'Refresh',exact:true})
 const select=async n=>{await picker.click();await p.locator('.ui-popover-menu').getByRole('button',{name:n+' days',exact:true}).click()}
 const snapshots=[]
 async function view(d,range){
  await root.getByText('Top users by message count in last '+range+' days',{exact:true}).waitFor()
  assert(await root.getByText('Last '+range+' days: Active / New / Enrollments',{exact:true}).isVisible())
  assert(await root.getByText('#1 Window'+d+' (teacher)',{exact:true}).isVisible())
  assert(await root.getByText(String(1000+d),{exact:true}).isVisible())
  await root.locator('.trend-area-chart canvas').first().waitFor()
  // Inspect the already-mounted chart through the bundled ECharts public API.
  const core=fs.readdirSync(path.join(dist,'assets')).find(f=>/^echartsCore-.*\.js$/.test(f))
  assert(core,'compiled ECharts module missing')
  await p.waitForFunction(async ({core,range})=>{
    const api=Object.values(await import('/assets/'+core)).find(x=>x&&typeof x.getInstanceByDom==='function')
    const opt=api?.getInstanceByDom(document.querySelector('.trend-area-chart'))?.getOption()
    return opt?.xAxis?.[0]?.data?.length===range && opt.series.length===3 && opt.series.every(s=>s.data.length===range)
  },{core,range})
  snapshots.push({data:d,labelsAndAxis:range})
 }
 await p.goto(origin+'/admin/console',{waitUntil:'networkidle'})
 await view(180,180)
 const initial=calls.length;await select(7)
 await view(180,mode==='before'?7:180);assert.equal(calls.length,initial)
 await refresh.click();await p.waitForFunction(()=>!!document.querySelector('[role=status]'))
 await select(30)
 assert(held);await held()
 await view(7,mode==='before'?30:7)
 assert.match(await picker.innerText(),/30/)
 failNext=true;await refresh.click()
 await root.getByRole('alert').getByText('Synthetic window error',{exact:true}).waitFor()
 await root.getByRole('alert').getByRole('button').click()
 await view(30,30)
 const ranges=k=>calls.map(x=>new URL(x,origin)).filter(u=>u.pathname===k).map(u=>u.searchParams.get('days'))
 for(const k of ['/api/admin/dashboard/overview','/api/admin/analytics/series/overview','/api/admin/dashboard/ai-usage-overview'])assert.deepEqual(ranges(k),['180','7','30','30'])
 assert.deepEqual(ranges('/api/admin/dashboard/ability-radar-overview'),['0','0','0','0'])
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
 console.log(JSON.stringify({mode,snapshots,submittedWindows:[180,7,30,30],writes:0,pageErrors:0}))
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
