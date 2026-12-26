// Synthetic student goals; test only the goals section and normal read/retry operations.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]), before=process.argv[3]==='before'
assert(['before','after'].includes(process.argv[3]))
const origin='http://127.0.0.1:39754'
const fixtures=[
  ['active','2099-01-02','Active'],['active','2000-01-01','Overdue'],
  ['active','2099-01-01','Overdue',{overdue:true}],
  ['active','2000-01-01','Active',{overdue:true,achievedAt:'2001-01-01'}],
  ['active',null,'Active'],['active','not-a-date','Active'],['achieved','2000-01-01','Achieved'],
  ['paused','2000-01-01','Paused',{overdue:true}],['cancelled','2000-01-01','Cancelled']
]
const goals=fixtures.map(([status,targetDate,label,extra],i)=>({id:300+i,title:'Goal fixture '+i,status,targetDate,dimensionId:1,targetScore:4,currentScore:2,progress:50,priority:'medium',...extra}))
async function check(browser,mode){
 const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',locale:'en-US',timezoneId:'Asia/Hong_Kong'})
 page.setDefaultTimeout(8000)
 const reads=[],writes=[],errors=[]
 try {
  await page.addInitScript(()=>{
   localStorage.setItem('locale','en-US'); localStorage.setItem('token','fixture-only');
   window.EventSource=class{addEventListener(){} close(){}};
   window.goalWork={filters:0,visits:0}
   const filter=Array.prototype.filter
   Array.prototype.filter=function(cb,thisArg){
    if (!this.length || !this[0]?.title?.startsWith?.('Goal fixture ')) return filter.call(this,cb,thisArg)
    window.goalWork.filters++
    return filter.call(this,(...args)=>{window.goalWork.visits++;return cb.apply(thisArg,args)})
   }
  })
  page.on('pageerror',e=>errors.push(e.message))
  await page.routeWebSocket('**/*',r=>r.close())
  await page.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'){writes.push(req.method()+' '+k);return r.abort()}
   if(u.origin!==origin) return r.abort()
   if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
    return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
   }
   reads.push(k)
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:'12',role:'STUDENT',username:'fixture-student'})
   if(k==='/api/ability/student/goals'){
    if(mode==='retry' && reads.filter(x=>x===k).length===1)return r.fulfill({status:503,json:{code:503,message:'Fixture unavailable'}})
    return ok(mode==='empty'?[]:goals)
   }
   if(k==='/api/students/my-courses/paged'||k==='/api/courses') return ok({page:1,size:20,total:0,totalPages:0,items:[]})
   return ok(/unread.*count/.test(k)?0:[])
  })
  await page.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
  const section=page.locator('.perf-section--medium').filter({has:page.getByText('Ability Goals',{exact:true})}).first()
  const verifyCounts=async(vals)=>{for(const [i,title] of ['Active','Overdue','Achieved'].entries())await section.getByText(title+' '+vals[i],{exact:true}).waitFor()}
  if(mode==='retry'){await section.getByRole('button',{name:'Retry',exact:true}).waitFor();await verifyCounts([0,0,0]);await section.getByRole('button',{name:'Retry',exact:true}).click()}
  if(mode==='empty'){await section.getByText('No goals yet.',{exact:false}).waitFor();await verifyCounts([0,0,0])}
  else{
   await verifyCounts([4,2,1])
   for(let i=0;i<goals.length;i++){
    const row=section.getByText(goals[i].title,{exact:true}).locator('..')
    await row.getByText(fixtures[i][2],{exact:true}).waitFor()
   }
  }
  const work=await page.evaluate(()=>({...window.goalWork}))
  assert.deepEqual(work,before&&mode!=='empty'?{filters:3,visits:3*goals.length}:{filters:0,visits:0})
  assert.equal(reads.filter(x=>x==='/api/ability/student/goals').length,mode==='retry'?2:1)
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS',mode,JSON.stringify({work,goalGETs:mode==='retry'?2:1,writes,errors}))
 }finally{await page.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
 try{for(const m of process.argv.includes('--smoke')?['normal']:['normal','empty','retry'])await check(b,m)}
 finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
