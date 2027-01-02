// node admin-content-first-load.cjs DIST before|after
// Actual compiled course page, normal navigation/Retry only. All API responses synthetic.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),mode=process.argv[3];assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39657', n=mode==='before'?2:1
const chapters='/api/chapters/course/51', lessons='/api/lessons/course/51',
 assignments='/api/assignments',mat='/api/lessons/17/materials',notes='/api/admin/courses/51/lesson-notes'
const pageOf=items=>({items,total:items.length,page:1,totalPages:1})
async function check(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}})
 const reads=[],writes=[],externals=[],errors=[],stages=[]
 let revision=1,chapterFailure=scenario==='retry',empty=scenario==='empty'
 try{
  p.setDefaultTimeout(10000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'){writes.push(k);return r.abort()}
   if(u.origin!==origin){externals.push(k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   reads.push(k+u.search)
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
   if(k===chapters)return chapterFailure?r.fulfill({status:503,json:{message:'Fixture chapter unavailable'}}):ok(empty?[]:[{id:7,title:'Chapter '+revision}])
   if(k===lessons)return ok(empty?[]:[{id:17,chapterId:7,title:'Lesson '+revision}])
   if(k===assignments){
    assert.equal(u.searchParams.get('page'),'1');assert.equal(u.searchParams.get('size'),'200');assert.equal(u.searchParams.get('courseId'),'51')
    return scenario==='assignment-failure'?r.fulfill({status:503,json:{message:'Fixture assignment unavailable'}}):ok(pageOf(empty?[]:[{id:111,lessonId:17,title:'Assignment '+revision}]))
   }
   if(k===notes)return ok(pageOf([{studentId:1,lessonId:17,notes:'Note '+revision}]))
   if(k.includes('/students')||k==='/api/admin/ability-reports')return ok(pageOf([]))
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),aside=main.locator('aside'),heading=main.locator('section h4').first()
  const tab=label=>main.locator('button[aria-pressed]').filter({hasText:label})
  const ready=()=>p.waitForLoadState('networkidle')
  let cursor=0
  async function visible(){
   await aside.getByText('Chapter '+revision,{exact:true}).waitFor()
   assert.equal(await heading.innerText(),'Lesson '+revision)
   await main.getByText('Note '+revision,{exact:true}).waitFor()
   if(scenario!=='assignment-failure')await main.getByText('Assignment '+revision,{exact:true}).waitFor()
   assert.equal(await tab('内容').getAttribute('aria-pressed'),'true')
   assert.equal(await tab('内容').innerText().then(t=>t.includes('1')),true)
  }
  function snap(label,expected){
   const list=reads.slice(cursor);cursor=reads.length
   const counts=[chapters,lessons,assignments,mat,notes].map(k=>list.filter(s=>s.split('?')[0]===k).length)
   assert.deepEqual(counts,expected,label);stages.push({label,counts,requests:list.sort()})
  }
  await p.goto(origin+'/admin/courses/51?tab='+(scenario==='navigate'?'students':'content'),{waitUntil:'networkidle'})
  if(scenario==='navigate'){
   assert.equal(await aside.count(),0);assert.equal(await tab('学生').getAttribute('aria-pressed'),'true')
   snap('students-first',[0,1,0,0,0])
   await tab('内容').click();await visible();await ready();snap('first-content',[n,n,n,1,1])
   await tab('内容').click();await ready();snap('same-content',[0,0,0,0,0])
   await tab('学生').click();await aside.waitFor({state:'detached'});await ready();snap('leave-content',[0,0,0,0,0])
   revision++;await tab('内容').click();await visible();await ready();snap('fresh-revisit',[n,n,n,1,1])
  }else if(scenario==='retry'){
   const alert=main.getByRole('alert')
   await alert.getByText('Fixture chapter unavailable',{exact:true}).waitFor();snap('failure',[n,n+1,0,0,0])
   await alert.getByRole('button',{name:'重试'}).click();await ready();await alert.getByText('Fixture chapter unavailable',{exact:true}).waitFor();snap('retry-still-failing',[1,1,0,0,0])
   chapterFailure=false;await alert.getByRole('button',{name:'重试'}).click();await visible();await ready();snap('retry-recovers',[1,1,1,1,1])
  }else if(scenario==='empty'){
   await aside.waitFor();assert.equal(await aside.getByRole('button').count(),0);assert.equal(await main.getByRole('alert').count(),0)
   snap('empty',[n,n+1,n,0,0])
  }else{
   await visible();await ready();assert.equal(await main.getByRole('alert').count(),0)
   if(scenario==='assignment-failure')assert.equal(await main.getByText('Assignment 1',{exact:true}).count(),0)
   snap(scenario,[n,n+1,n,1,1])
  }
  assert.deepEqual(writes,[]);assert.deepEqual(externals,[]);assert.deepEqual(errors,[])
  console.log(mode,scenario,JSON.stringify({stages,writes,externals,errors}))
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 try{for(const s of ['direct','empty','retry','navigate','assignment-failure'])await check(b,s)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
