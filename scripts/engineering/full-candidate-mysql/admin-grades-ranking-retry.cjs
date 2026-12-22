// Compiled grades panel; ordinary synthetic read requests only, fully intercepted.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const [dir,mode,...args]=process.argv.slice(2),dist=path.resolve(dir),after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39744',ca='/api/teachers/analytics/course/51',cp='/api/teachers/analytics/class-performance/51',rk=ca+'/students',
 radar='/api/teachers/ability/radar',ins='/api/teachers/ability/dimension-insights',cases=['initial','page','size','to-empty','empty','obsolete','obsolete503']
async function run(browser,scenario){
 assert(cases.includes(scenario))
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}})
 const rank=[],reads=[],bad=[],errors=[],late=scenario.startsWith('obsolete')
 let resume,hold=new Promise(r=>resume=r),fail=['initial','to-empty'].includes(scenario),coreFail=late
 p.setDefaultTimeout(10000)
 try{
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}
   const send=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.send=function(...args){this.addEventListener('loadend',()=>{if(this.getResponseHeader('X-Old-Read'))setTimeout(()=>window.oldReadSettled=true,0)},{once:true});return send.apply(this,args)}
  })
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',w=>w.close())
  await p.route('**/*',async r=>{
   const q=r.request(),u=new URL(q.url()),k=u.pathname,m=q.method()
   if(u.origin!==origin||!(m==='GET'||m==='POST'&&k===ins)||k.startsWith('/api/')&&/export|download/i.test(k)){bad.push([m,k]);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}}),failure=msg=>r.fulfill({status:503,json:{message:msg}}),isRank=k===rk&&u.searchParams.get('sortBy')==='radar'
   reads.push(isRank?'rank':k)
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
   if(k===ca)return ok({totalStudents:25,totalAssignments:3,averageScore:81.6})
   if(k===cp){if(coreFail){coreFail=false;return failure('Core unavailable')}return ok({gradeDistribution:[]})}
   if(isRank){
    const page=Number(u.searchParams.get('page')),size=Number(u.searchParams.get('size')),n=rank.length
    assert.deepEqual(Object.fromEntries(u.searchParams),{page:String(page),size:String(size),sortBy:'radar'});rank.push([page,size])
    if(late&&n===0){await hold;const error=scenario==='obsolete503';return r.fulfill({status:error?503:200,headers:{'X-Old-Read':'yes'},json:error?{message:'Obsolete failure'}:{code:200,data:{items:[{studentId:99,studentName:'Obsolete row'}],total:1}}})}
    if(fail)return failure('Ranking unavailable')
    const items=['to-empty','empty'].includes(scenario)?[]:Array.from({length:Math.min(size,25-(page-1)*size)},(_,i)=>({studentId:41+(page-1)*size+i,studentName:'Student '+(41+(page-1)*size+i)}))
    return ok({items,total:items.length?25:0})
   }
   if(k===ins){assert.deepEqual(q.postDataJSON(),{courseId:'51',studentId:'41',includeClassAvg:'both'});return ok({items:[{name:'Insight 41',analysis:'fixture',scoreA:80}]})}
   if(k===radar){assert.deepEqual(Object.fromEntries(u.searchParams),{courseId:'51',studentId:'41'});return ok({dimensions:['Axis 41'],studentScores:[80]})}
   if(k===rk||k==='/api/assignments'||k==='/api/admin/ability-reports')return ok({items:[],total:0})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),head=main.getByRole('heading',{name:'学生表现排行'}),row=i=>main.locator('li').filter({hasText:'Student '+i}),alert=main.getByRole('alert')
  const idle=()=>p.waitForLoadState('networkidle'),retry=async()=>{await alert.getByRole('button',{name:'重试'}).click();await idle()}
  await p.goto(origin+'/admin/courses/51?tab=grades',{waitUntil:late?'domcontentloaded':'networkidle'})
  if(late){
   await alert.getByText('Core unavailable',{exact:true}).waitFor();await alert.getByRole('button',{name:'重试'}).click()
   await row(41).waitFor();await main.getByText('Insight 41',{exact:true}).waitFor()
   resume();await p.waitForFunction(()=>window.oldReadSettled)
   if(after){await row(41).waitFor();assert.equal(await main.getByText('Obsolete row',{exact:true}).count(),0);assert.equal(await alert.count(),0)}
   else if(scenario==='obsolete')await main.getByText('Obsolete row',{exact:true}).waitFor()
   else await row(41).waitFor({state:'detached'})
   assert.deepEqual(rank,[[1,10],[1,10]])
  }else{
   await head.waitFor();let key=[1,10]
   if(['page','size'].includes(scenario)){
    await row(41).waitFor();await main.getByText('Insight 41',{exact:true}).waitFor()
    fail=true
    if(scenario==='page'){key=[2,10];await main.locator('.pg-btn').nth(2).click()}
    else {key=[1,20];await main.locator('button.ui-pill--select').filter({hasText:/^10$/}).click();await p.locator('.ui-popover-menu:visible').getByRole('button',{name:'20',exact:true}).click()}
    await idle()
   }
   const earlier=['page','size'].includes(scenario)?[[1,10]]:[]
   assert.deepEqual(rank,[...earlier,key])
   if(scenario==='empty'){await main.getByText('无内容',{exact:true}).first().waitFor();assert.equal(await alert.count(),0);assert.equal(await main.locator('li').count(),0);assert(!reads.includes(radar));assert(!reads.includes(ins))}
   else if(!after){await main.getByText('无内容',{exact:true}).first().waitFor();assert.equal(await alert.count(),0);assert.equal(await main.getByRole('button',{name:'重试'}).count(),0);assert.equal(await main.locator('li').count(),0)}
   else {
    await alert.getByText('Ranking unavailable',{exact:true}).waitFor()
    if(earlier.length){
     await main.getByText('Insight 41',{exact:true}).waitFor()
     assert.equal(await main.getByRole('button',{name:'导出当前学生',exact:true}).isEnabled(),true)
    }
    const start=reads.length;await retry();await alert.getByText('Ranking unavailable',{exact:true}).waitFor()
    assert.deepEqual(reads.slice(start),['rank']);fail=false;await retry()
    await alert.waitFor({state:'detached'})
    if(scenario==='to-empty'){await main.getByText('无内容',{exact:true}).first().waitFor();assert.equal(await main.locator('li').count(),0);assert.equal(await main.locator('button').filter({hasText:'导出当前学生'}).isDisabled(),true)}
    else {await row(scenario==='page'?51:41).waitFor();await main.getByText('Insight 41',{exact:true}).waitFor();assert.equal((await main.locator('.pg-current').innerText()).trim(),String(key[0]))}
    assert.deepEqual(rank,[...earlier,key,key,key]);assert.deepEqual(reads.slice(start),['rank','rank',...(scenario==='initial'?[radar,ins]:[])])
   }
  }
  assert.deepEqual(errors,[]);assert.deepEqual(bad,[])
  console.log(JSON.stringify({mode,scenario,rank,radar:reads.filter(k=>k===radar).length,insights:reads.filter(k=>k===ins).length,unexpected:bad,pageErrors:errors}))
 }finally{resume();await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const s of args.length?args:cases)await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
