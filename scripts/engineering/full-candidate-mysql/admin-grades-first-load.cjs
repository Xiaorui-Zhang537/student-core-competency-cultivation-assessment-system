// node admin-grades-first-load.cjs DIST before|after
// Complete compiled UI, synthetic loopback only. The two allowed POSTs compute read-only
// radar comparisons/insights from synthetic IDs; all requests are answered locally.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],n=mode==='before'?2:1
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39693',ca='/api/teachers/analytics/course/51',cp='/api/teachers/analytics/class-performance/51',
 rank=ca+'/students',as='/api/assignments',radar='/api/teachers/ability/radar',cmp=radar+'/compare',ins='/api/teachers/ability/dimension-insights'
const paged=items=>({items,total:items.length,totalPages:1,page:1})
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}})
 const reads=[],stages=[],writes=[],external=[],errors=[]
 let rev=1,fail=scenario==='retry',cursor=0
 try{
  p.setDefaultTimeout(9000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
   if(u.origin!==origin){external.push(k);return r.abort()}
   if((k.startsWith('/api/')&&/export|download/i.test(k))||!(m==='GET'||(m==='POST'&&[ins,cmp].includes(k)))){writes.push([m,k]);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}}),body=m==='POST'?req.postDataJSON():null
   const countsKey=k===rank&&u.searchParams.get('sortBy')!=='radar'?'parent-roster':k
   reads.push({key:countsKey,method:m,path:k+u.search,body})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
   if(k===ca)return ok({totalStudents:12+rev,totalAssignments:4+rev,completionRate:73,averageScore:81.6})
   if(k===cp)return fail?r.fulfill({status:503,json:{message:'Synthetic class unavailable'}}):ok({gradeDistribution:[]})
   if(k===as){assert.deepEqual(Object.fromEntries(u.searchParams),{page:'1',size:'200',sort:'createdAt,desc',courseId:'51'});return ok(paged([{id:11,title:'Task X'}]))}
   if(k===rank&&countsKey===rank){
    assert.deepEqual(Object.fromEntries(u.searchParams),{page:'1',size:'10',sortBy:'radar'})
    return ok(paged(scenario==='empty'?[]:[{studentId:41,studentName:'Alpha '+rev},{studentId:42,studentName:'Beta '+rev}]))
   }
   if(k===radar){assert.equal(m,'GET');assert.deepEqual(Object.keys(Object.fromEntries(u.searchParams)).sort(),['courseId','studentId']);assert.equal(u.searchParams.get('courseId'),'51');return ok({dimensions:['Fixture axis'],studentScores:[81],classAvgScores:[63]})}
   if(k===ins||k===cmp){
    assert.equal(m,'POST');assert.deepEqual(body,{courseId:'51',studentId:body.studentId,includeClassAvg:'both'});assert(['41','42'].includes(body.studentId))
    return k===ins?ok({items:[{name:'Axis '+body.studentId,scoreA:81,analysis:'Synthetic analysis',suggestion:'Synthetic feedback'}]}):
      ok({dimensions:['Fixture axis'],seriesA:{studentScores:[81],classAvgScores:[63]},seriesB:{studentScores:[80],classAvgScores:[61]}})
   }
   if(k===rank||k==='/api/admin/ability-reports')return ok(paged([]))
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),tab=s=>main.locator('button[aria-pressed]').filter({hasText:s})
  const check=async(id='41')=>{
   const row=main.locator('li').filter({hasText:(id==='41'?'Alpha ':'Beta ')+rev})
   await row.waitFor();assert.equal((await row.getByRole('button').innerText()).trim(),'已选为分析对象')
   await main.getByText('Axis '+id,{exact:true}).waitFor()
   await main.getByText('81.6',{exact:true}).waitFor()
   assert.equal(await tab('成绩').getAttribute('aria-pressed'),'true')
   assert((await tab('成绩').innerText()).includes(String(4+rev)))
  }
  const ready=()=>p.waitForLoadState('networkidle')
  function snap(label,expected,id='41'){
   const list=reads.slice(cursor);cursor=reads.length
   const counts=[ca,cp,as,rank,radar,cmp,ins].map(k=>list.filter(r=>r.key===k).length)
   assert.deepEqual(counts,expected,label)
   for(const r of list){if(r.key===radar)assert.equal(new URL(r.path,origin).searchParams.get('studentId'),id);if([ins,cmp].includes(r.key))assert.equal(r.body.studentId,id)}
   stages.push({label,counts,requests:list.map(r=>r.method+' '+r.path+(r.body?' '+JSON.stringify(r.body):'')).sort()})
  }
  await p.goto(origin+'/admin/courses/51?tab='+(scenario==='navigate'?'students':'grades'),{waitUntil:'networkidle'})
  if(scenario==='empty'){
   await main.getByRole('heading',{name:'学生表现排行'}).waitFor()
   assert.equal(await main.locator('button').filter({hasText:'导出当前学生'}).isDisabled(),true)
   snap('empty',[n+1,n,n,n,0,0,0])
  }else if(scenario==='retry'){
   const err=main.getByRole('alert'),msg=err.getByText('Synthetic class unavailable',{exact:true})
   await msg.waitFor();snap('failure',[n+1,n,n,n,0,0,0])
   await err.getByRole('button',{name:'重试'}).click();await ready();await msg.waitFor();snap('still-fails',[1,1,1,1,0,0,0])
   fail=false;await err.getByRole('button',{name:'重试'}).click();await check();await ready();snap('recovers',[1,1,1,1,1,0,1])
  }else if(scenario==='navigate'){
   snap('students-first',[1,0,0,0,0,0,0]);await tab('成绩').click();await check();await ready();snap('open',[n,n,n,n,n,0,n])
   await tab('成绩').click();await ready();snap('same',[0,0,0,0,0,0,0])
   await tab('学生').click();await main.getByText('Axis 41',{exact:true}).waitFor({state:'detached'});await ready();snap('leave',[0,0,0,0,0,0,0])
   rev++;await tab('成绩').click();await check();await ready();snap('revisit',[n,n,n,n,n,0,n])
  }else{
   await check();snap('direct',[n+1,n,n,n,n,0,n])
   await main.locator('li').filter({hasText:'Beta 1'}).getByRole('button').click();await check('42');await ready();snap('pick',[0,0,0,0,1,0,1],'42')
   const toggle=main.getByText('开启对比',{exact:true}).locator('..').getByRole('button')
   await toggle.click();await ready();assert.equal(await toggle.getAttribute('aria-pressed'),'true');await check('42');snap('compare-on',[0,0,0,0,0,1,1],'42')
   await main.locator('button').filter({hasText:'刷新'}).first().click();await ready();await check('42');snap('refresh-compare',[0,0,0,0,0,1,1],'42')
   await toggle.click();await ready();await check('42');snap('compare-off',[0,0,0,0,1,0,1],'42')
  }
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[])
  console.log(mode,scenario,JSON.stringify({stages,writes,external,errors}))
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 try{for(const s of ['direct','empty','retry','navigate'])await run(b,s)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
