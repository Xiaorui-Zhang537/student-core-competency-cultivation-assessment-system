// node admin-reports-first-load.cjs DIST before|after. Compiled UI, synthetic read-only loopback.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],n=mode==='before'?2:1
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39638',as='/api/assignments',report='/api/admin/ability-reports'
const paged=items=>({items,total:items.length,totalPages:1,page:1})
async function test(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}})
 const requests=[],stages=[],invalid=[],errors=[]
 let rev=1,failure=scenario==='retry'?'Fixture initial failure':'',cursor=0
 try{
  p.setDefaultTimeout(9000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('download',()=>invalid.push('unexpected browser download'));p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname
   if(u.origin!==origin||r.request().method()!=='GET'||(k.startsWith('/api/')&&/export|download/i.test(k))){invalid.push(k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   requests.push(k+u.search)
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Demo course'}})
   if(k===as){assert.deepEqual(Object.fromEntries(u.searchParams),{page:'1',size:'200',courseId:'51'});return ok(paged([{id:1,title:'Task '+rev}]))}
   if(k===report){
    const size=u.searchParams.get('size')
    assert(['1','10'].includes(size));assert.deepEqual(Object.fromEntries(u.searchParams),{page:'1',size,courseId:'51'})
    if(size==='10'&&failure)return r.fulfill({status:503,json:{message:failure}})
    return ok(paged(scenario==='empty'?[]:[{id:10,studentId:22,assignmentId:1,title:'Report '+rev,createdAt:'2026-01-01'}]))
   }
   if(k==='/api/teachers/analytics/course/51/students')return ok(paged([{studentId:42,studentName:'F17'}]))
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'), tab=label=>main.locator('button[aria-pressed]').filter({hasText:label})
  const row=()=>main.getByRole('cell').getByText('Report '+rev,{exact:true}),alert=main.getByRole('alert')
  const ready=()=>p.waitForLoadState('networkidle')
  const studentReady=async()=>{await main.getByRole('cell').getByText('F17',{exact:true}).waitFor();assert.equal(await tab('学生').getAttribute('aria-pressed'),'true');await ready()}
  const visible=async()=>{await row().waitFor();await main.getByRole('cell').getByText('Task '+rev,{exact:true}).first().waitFor();assert.equal(await tab('报告').getAttribute('aria-pressed'),'true');await ready()}
  function snap(label,expected){
   const list=requests.slice(cursor);cursor=requests.length
   const counts=[list.filter(k=>k.startsWith(as+'?')).length,...['10','1'].map(size=>list.filter(k=>k.startsWith(report+'?')&&new URL(k,origin).searchParams.get('size')===size).length)]
   assert.deepEqual(counts,expected,label);stages.push({label,counts,requests:list.sort()})
  }
  await p.goto(origin+'/admin/courses/51?tab='+(scenario==='navigate'?'students':'reports'),{waitUntil:'networkidle'})
  if(scenario==='navigate'){
   await studentReady();snap('students-first',[0,0,1]);await tab('报告').click();await visible();snap('open',[n,n,0])
   await tab('报告').click();await ready();snap('same',[0,0,0]);await tab('学生').click();await row().waitFor({state:'detached'});await studentReady();snap('leave',[0,0,0])
   rev++;await tab('报告').click();await visible();snap('revisit',[n,n,0])
  }else if(scenario==='retry'){
   const msg=()=>alert.getByText(failure,{exact:true}),retry=alert.getByRole('button',{name:'重试',exact:true})
   await msg().waitFor();snap('failure',[n,n,1]);failure='Fixture retry failure';await retry.click();await msg().waitFor();await ready();snap('still-fails',[1,1,0])
   failure='';await retry.click();await visible();await alert.waitFor({state:'detached'});snap('recovers',[1,1,0])
  }else if(scenario==='empty'){
   await main.getByRole('table').getByRole('status').getByRole('heading').waitFor();assert.equal(await main.locator('td .line-clamp-1').count(),0);assert.equal(await alert.count(),0);snap('empty',[n,n,1])
  }else{
   await visible();snap('direct',[n,n,1]);rev++;await main.getByRole('button',{name:'刷新',exact:true}).last().click();await visible();snap('refresh',[1,1,0])
  }
  assert.deepEqual(invalid,[]);assert.deepEqual(errors,[]);console.log(mode,scenario,JSON.stringify({stages,invalid,errors}))
 }finally{await p.close()}
}
;(async()=>{const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default;const b=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true});try{for(const s of ['direct','empty','retry','navigate'])await test(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
