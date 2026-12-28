// Synthetic signed-in student's real course-store entry point. Never query a live server.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [directory,mode,...chosen] = process.argv.slice(2), fixed = mode === 'after'
assert(directory && ['before','after'].includes(mode))
const dist=path.resolve(directory), origin='http://127.0.0.1:39779'
const cases=['partial-member','partial-new','error-retry','no-total','complete','late']
const base=Array.from({length:12},(_,i)=>({id:200+i,title:'Fixture own '+i,teacherName:'Fixture',progress:0}))
const target={id:888,title:'Fixture catalog target',teacherName:'Fixture'}, first=base[0]
const list='/api/students/my-courses/paged', catalog='/api/courses', status=catalog+'/888/enrollment-status', write=catalog+'/888/enroll'
const pageOf=(rows,total,size)=>({items:rows,total,page:1,size,totalPages:Math.ceil(total/size)})
async function run(browser,scenario){
 const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:960}})
 const p=await ctx.newPage(), calls=[], errors=[]
 const zh=scenario==='error-retry',complete=scenario==='complete'
 const lang=zh?'zh-CN':'en-US',check=zh?'查询选课状态':'Check enrollment',retry=zh?'重试查询选课状态':'Retry enrollment check'
 const enroll=zh?'加入课程':'Enroll',withdraw=zh?'退课':'Unenroll',close=zh?'关闭':'Close',browse=zh?'浏览课程':'Browse Courses'
 const ownRows=complete?[...base]:[...base,...Array.from({length:1187},(_,i)=>({id:5000+i,title:'Off-page '+i}))]
 if(['partial-member','error-retry','late','no-total'].includes(scenario))ownRows.push(target)
 const isOwned=()=>ownRows.some(c=>c.id===target.id)
 let release,lateGate=new Promise(r=>release=r)
 try{
  p.setDefaultTimeout(25000);p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(locale=>{localStorage.setItem('locale',locale);localStorage.setItem('token','fixture-only')
    window.EventSource=class{close(){}addEventListener(){}}},lang)
  await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
    if(u.origin!==origin){errors.push(u.origin);return route.abort()}
    if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return m==='GET'&&f.startsWith(dist+path.sep)?route.fulfill({path:f}):route.abort()}
    const ok=data=>route.fulfill({json:{code:200,data}})
    if(k===list){
      if(u.searchParams.get('size')==='1000')return ok(pageOf([],0,1000))
      if(u.search){assert.equal(u.searchParams.get('page'),'1');assert.equal(u.searchParams.get('size'),'12');calls.push('page')}
      else calls.push('refresh')
      const rows=ownRows.slice(0,12);return ok(scenario==='no-total'?{items:rows}:pageOf(rows,ownRows.length,12))
    }
    if(k===catalog){assert.equal(u.searchParams.get('size'),'20');calls.push('catalog');return ok(pageOf([first,target],2,20))}
    if(k===status){
      assert.equal(m,'GET');assert.equal(req.headers().authorization,'Bearer fixture-only');calls.push('check')
      if(scenario==='error-retry' && calls.filter(x=>x==='check').length===1)return ok('false')
      if(scenario==='late')await lateGate
      return ok(isOwned())
    }
    if(k===write){assert.ok(['POST','DELETE'].includes(m));calls.push(m);assert.equal(isOwned(),m==='DELETE');if(m==='POST')ownRows.push(target);else ownRows.splice(ownRows.findIndex(c=>c.id===target.id),1);return route.fulfill({json:{code:200,message:'OK'}})}
    if(m!=='GET'){errors.push(m+' '+k);return route.abort()}
    if(k==='/api/users/profile')return ok({id:42,role:'STUDENT',username:'Fixture'})
    if(k==='/api/students/dashboard')return ok({stats:{},recentCourses:[base[0]],pendingAssignments:[]})
    if(k.endsWith('/enrollment-status'))errors.push('unsolicited read '+k)
    return ok(/unread.*count/i.test(k)?0:[])
  })
  const card=title=>p.locator('.course-store-card').filter({has:p.getByRole('heading',{name:title,exact:true})})
  const btn=name=>card(target.title).getByRole('button',{name,exact:true})
  const modal=p.locator('.modal-shell').filter({has:p.getByRole('heading',{name:zh?'课程商店':'Course Store',exact:true})})
  const show=()=>p.getByRole('button',{name:browse,exact:true}).click(),hide=async()=>{await modal.getByRole('button',{name:close,exact:true}).click();await modal.waitFor({state:'hidden'})}
  await p.goto(origin+'/student/courses',{waitUntil:'domcontentloaded'});await show()
  await card(first.title).getByRole('button',{name:withdraw,exact:true}).waitFor()
  await btn(fixed&&!complete?check:enroll).waitFor()
  assert.deepEqual(calls,['page','catalog'])
  if(fixed&&!complete){
   const awaited=p.waitForRequest(r=>new URL(r.url()).pathname===status)
   await btn(check).evaluate(el=>{el.click();el.click()});await awaited
   if(scenario==='late'){
     const response=p.waitForResponse(r=>new URL(r.url()).pathname===status)
     await hide();await p.getByRole('button',{name:'Dashboard',exact:true}).first().click()
     await p.waitForURL('**/student/dashboard');release();await response
     await p.getByRole('button',{name:'My Courses',exact:true}).first().click();await p.waitForURL('**/student/courses')
     await show();await btn(check).waitFor();assert.deepEqual(calls,['page','catalog','check','page','catalog'])
   }else{
     if(scenario==='error-retry'){await btn(retry).waitFor();assert.deepEqual(calls,['page','catalog','check']);await btn(retry).click()}
     const before=isOwned()?withdraw:enroll,after=isOwned()?enroll:withdraw
     await btn(before).waitFor()
     const n=scenario==='error-retry'?2:1
     await hide();await show();await btn(before).waitFor();assert.deepEqual(calls,['page','catalog',...Array(n).fill('check')])
     if(['partial-new','partial-member'].includes(scenario)){
       if(isOwned())p.once('dialog',d=>d.accept())
       const expectedWrite=isOwned()?'DELETE':'POST'
       await btn(before).click();await btn(check).waitFor();await btn(check).click();await btn(after).waitFor()
       assert.deepEqual(calls,['page','catalog','check',expectedWrite,'refresh','check'])
     }
   }
  }else{await hide();await show();await btn(enroll).waitFor();assert.deepEqual(calls,['page','catalog'])}
  assert.deepEqual(errors,[]);console.log(JSON.stringify({mode,scenario,calls}))
 }finally{release();await ctx.close()}
}
;(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
try{for(const s of chosen.length?chosen:cases){assert(cases.includes(s));await run(browser,s)}}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
