// node analytics-student-option-labels.cjs DIST before|after [admin|teacher|pool|empty|locale ...]
// Compiled views, fully intercepted synthetic ranking and analysis reads, no server.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const [dir,mode,...only]=process.argv.slice(2),dist=path.resolve(dir),after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39732',ca='/api/teachers/analytics/course/51',rank=ca+'/students',
 radar='/api/teachers/ability/radar',ins='/api/teachers/ability/dimension-insights'
const cases=['admin','teacher','pool','empty','locale']
async function run(b,name){
 assert(cases.includes(name))
 const admin=!['teacher','pool'].includes(name),pool=name==='pool',empty=name==='empty'
 const page=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}}),
   reads=[],ranking=[],unexpected=[],errors=[],snapshots=[]
 page.setDefaultTimeout(12000)
 try{
  await page.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  page.on('pageerror',e=>errors.push(e.message));await page.routeWebSocket('**/*',w=>w.close())
  await page.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
   if(u.origin!==origin||!(m==='GET'||m==='POST'&&k===ins)||k.startsWith('/api/')&&/export|download/i.test(k)){unexpected.push([m,k]);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   reads.push(m+' '+k+u.search)
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:admin?'ADMIN':'TEACHER',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
   if(k==='/api/courses')return ok({items:[{id:51,title:'Fixture course',teacherId:12}],total:1})
   if(k===rank&&u.searchParams.get('sortBy')==='radar'){
    const size=Number(u.searchParams.get('size')),include=u.searchParams.get('includeStudentOptions')==='true'
    assert.equal(u.searchParams.get('page'),'1');ranking.push([size,include])
    // A legacy pool read whose row count is incomplete leaves the teacher on visible-page options.
    if(size===1000)return ok({items:[],total:3})
    const rev=size===10?'Old':size===20?'New':'Third',ids=size===50?[43,42,41]:[41,42,43],
     rows=empty?[]:ids.map(id=>({studentId:id,studentName:rev+' '+id}))
    return ok({items:rows,total:rows.length,...(pool&&include?{studentOptions:rows.map(r=>({...r,studentName:'Pool '+r.studentId}))}:{})})
   }
   if(k===ca)return ok({totalStudents:empty?0:3,totalAssignments:2})
   if(k.startsWith('/api/teachers/analytics/')&&!k.endsWith('/students'))return ok({gradeDistribution:[]})
   if(k===ins)return ok({items:[]})
   if(k===radar)return ok({dimensions:[],studentScores:[],classAvgScores:[]})
   if(k===rank||k==='/api/assignments'||k==='/api/admin/ability-reports')return ok({items:[],total:0})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=page.getByRole('main'),sel=main.locator('button.ui-pill--select').filter({hasText:/Old|New|Pool|Third|请选择学生|select student/i}).first(),
   menu=page.locator('.ui-popover-menu:visible').last(),
   chooseSize=async(from,to)=>{await main.locator('button.ui-pill--select').filter({hasText:new RegExp('^'+from+'$')}).first().click();await menu.getByRole('button',{name:String(to),exact:true}).click();await page.waitForLoadState('networkidle')},
   check=async(label,expected,chosen)=>{await sel.waitFor();assert.equal((await sel.innerText()).trim(),chosen);await sel.click();await menu.waitFor();const options=(await menu.getByRole('button').allInnerTexts()).map(v=>v.trim());assert.deepEqual(options,expected);snapshots.push([label,chosen,options]);await sel.click();await menu.waitFor({state:'hidden'})}
  await page.goto(origin+(admin?'/admin/courses/51?tab=grades':'/teacher/analytics?courseId=51&studentId=41'),{waitUntil:'networkidle'})
  const ph='请选择学生',opts=(rev,ids=[41,42,43],prefix=ph)=>[prefix,...ids.map(id=>rev+' '+id)]
  if(empty){await check('empty',[ph],ph)}
  else{
   await main.locator('li').filter({hasText:'Old 41'}).waitFor()
   await check('initial',opts(pool?'Pool':'Old'),pool?'Pool 41':'Old 41')
   const count=reads.length
   await chooseSize(10,20);await main.locator('li').filter({hasText:'New 41'}).waitFor()
   const rev=pool?'Pool':after?'New':'Old'
   await check('same-ids',opts(rev),rev+' 41')
   assert.deepEqual(reads.slice(count),['GET '+rank+'?page=1&size=20&sortBy=radar'])
   if(name==='locale'){
    await page.getByRole('button',{name:'中文',exact:true}).click();await page.getByRole('button',{name:'English',exact:true}).click()
    await check('locale',opts('New',[41,42,43],'Select Student'),'New 41')
    // Change the translated placeholder without changing the selected locale or IDs.
    await page.evaluate(()=>{
     const app=document.querySelector('#app').__vue_app__
     const c=Object.getOwnPropertySymbols(app._context.provides).map(k=>app._context.provides[k]).find(v=>typeof v?.global?.mergeLocaleMessage==='function').global
     c.mergeLocaleMessage('en-US',{teacher:{analytics:{charts:{selectStudent:'Choose learner (fixture)'}}}})
    })
    await check('same-locale',opts('New',[41,42,43],after?'Choose learner (fixture)':'Select Student'),'New 41')
   }else if(!pool){
    await chooseSize(20,50);await main.locator('li').filter({hasText:'Third 43'}).waitFor()
    await check('changed-order',opts('Third',[43,42,41]),'Third 41')
   }
  }
  const expected=admin?[[10,false]]:[[10,true],...(!pool?[[1000,false]]:[])]
  if(!empty)expected.push([20,false]);if(!empty&&!pool&&name!=='locale')expected.push([50,false])
  assert.deepEqual(ranking,expected);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
  console.log(JSON.stringify({name,mode,ranking,snapshots,errors,unexpected}))
 }finally{await page.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const c of only.length?only:cases)await run(b,c)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
