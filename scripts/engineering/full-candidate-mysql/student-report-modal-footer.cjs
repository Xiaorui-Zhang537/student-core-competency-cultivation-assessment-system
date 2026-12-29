// Actual compiled synthetic student route, report footer geometry, real text download and keyboard.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39925',title='Fixture Coursework',reportTitle='Fixture Ability Report'
const first='Fixture paragraph 001',last='Fixture paragraph 080'
const feedback=Array.from({length:80},(_,i)=>'Fixture paragraph '+String(i+1).padStart(3,'0')+' — evidence and feedback for the synthetic learning activity.').join('\n')
const assignment={id:701,courseId:51,title,assignmentType:'course_bound',status:'published'}
const report={id:101,title:reportTitle,assignmentTitle:title,studentId:12,assignmentId:701,submissionId:901,overallScore:4,createdAt:'2022-01-01T12:00:00Z',rawJson:JSON.stringify({overall:{final_score:4,dimension_averages:{moral_reasoning:4,attitude:3,ability:5,strategy:4},holistic_feedback:feedback}})}
const cases=[[1440,900],[1280,720],[1024,600],[390,844],[360,640]]
async function run(browser,width,height){
 const p=await browser.newPage({viewport:{width,height},serviceWorkers:'block',reducedMotion:'reduce',acceptDownloads:true}),writes=[],external=[],errors=[],downloads=[]
 p.setDefaultTimeout(45000)
 try{
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){} close(){}}})
  p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text())});p.on('download',d=>downloads.push(d))
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(u.origin!==origin){external.push(u.origin);return r.abort()}
   if(req.method()!=='GET'){writes.push(k);return r.abort()}
   if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
    return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
   }
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'STUDENT',username:'Fixture'})
   if(k==='/api/students/my-courses/paged'||k==='/api/courses')return ok({items:[],page:1,size:10,total:0,totalPages:0})
   if(k==='/api/assignments/701')return ok(assignment)
   if(k==='/api/assignments/701/submission')return ok({id:901,assignmentId:701,status:'GRADED',content:'Synthetic submitted answer',fileIds:[]})
   if(k==='/api/files/related')return ok([])
   if(k==='/api/grades/student/12/assignment/701')return ok({id:1,status:'published',score:95,feedback:'Teacher reviewed'})
   if(k==='/api/ability/student/report/latest-by-context')return ok(report)
   return ok(/count/i.test(k)?0:[])
  })
  const url=origin+'/student/assignments/701/submit'
  await p.goto(url,{waitUntil:'domcontentloaded'})
  const trigger=p.getByRole('button',{name:'查看详情',exact:true})
  await trigger.click()
  const shell=p.locator('.modal-shell').filter({has:p.locator('[data-export-root]')})
  await shell.waitFor()
  const footer=shell.locator('.modal-footer-glass'),body=shell.locator('.modal-section-glass.overflow-auto')
  const buttons=footer.locator('button')
  assert.equal(await buttons.count(),4)
  assert.ok(await shell.getByText(last,{exact:false}).count()>0)
  const state=()=>buttons.evaluateAll(nodes=>nodes.map(el=>{
   const b=el.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2,hit=document.elementFromPoint(x,y)
   return {label:el.textContent.trim(),rect:[Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)],inside:b.left>=-1&&b.top>=-1&&b.right<=innerWidth+1&&b.bottom<=innerHeight+1,clickable:!!hit&&el.contains(hit),hit:hit?.className?.baseVal||String(hit?.className||'')}
  }))
  const geometry=await state()
  const scroll=await body.evaluate(el=>({height:el.clientHeight,scrollHeight:el.scrollHeight}))
  assert.ok(scroll.scrollHeight>scroll.height+100,JSON.stringify(scroll))
  await body.evaluate(el=>{el.scrollTop=el.scrollHeight})
  assert.ok(await body.evaluate(el=>el.scrollTop)>0)
  const bottom=await state()
  if(after){
   assert.ok(geometry.every(x=>x.inside&&x.clickable),JSON.stringify(geometry))
   assert.ok(bottom.every(x=>x.inside&&x.clickable),JSON.stringify(bottom))
   assert.ok(await p.locator('dialog.assignment-report').evaluate(el=>el.open&&el.matches(':modal')))
   const focused=()=>p.evaluate(()=>!!document.activeElement?.closest('dialog.assignment-report'))
   assert.ok(await focused())
   for(let i=0;i<12;i++){await p.keyboard.press('Tab');assert.ok(await focused(),'keyboard focus escaped')}
   for(let i=0;i<7;i++){await p.keyboard.press('Shift+Tab');assert.ok(await focused(),'reverse focus escaped')}
  }
  const textBtn=footer.getByRole('button',{name:'导出文本',exact:true})
  const textHit=bottom.find(x=>x.label==='导出文本')
  assert.ok(textHit)
  if(after||textHit.clickable){
   const download=p.waitForEvent('download',{timeout:45000})
   await textBtn.click()
   const d=await download;assert.equal(await d.failure(),null)
   assert.equal(d.suggestedFilename(),'Fixture_Coursework.txt')
   const content=fs.readFileSync(await d.path(),'utf8')
   assert.ok(content.includes(first)&&content.includes(last));assert.equal(downloads.length,1)
  }else assert.equal(downloads.length,0)
  if(after){
   await p.keyboard.press('Escape');await shell.waitFor({state:'detached'})
   assert.equal(await p.locator('dialog.assignment-report').count(),0)
   assert.ok(await trigger.evaluate(el=>document.activeElement===el),'close should return focus to report opener')
   await trigger.click();await shell.waitFor()
   await footer.getByRole('button',{name:'关闭',exact:true}).click();await shell.waitFor({state:'detached'})
   assert.ok(await trigger.evaluate(el=>document.activeElement===el))
  }else{
   // Baseline keyboard handling is observed instead of forcibly clicking covered controls.
   await p.keyboard.press('Escape')
   // The baseline can also have its close controls covered by the app nav.
   // Do not force a click through the covering element; close only via a real hit.
   if(await shell.count()){
    const close=footer.getByRole('button',{name:'关闭',exact:true})
    const header=shell.locator('.modal-header button')
    const hit=el=>el.evaluate(e=>{const b=e.getBoundingClientRect(),h=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return !!h&&e.contains(h)})
    if(await hit(close))await close.click()
    else if(await hit(header))await header.click()
   }
  }
  assert.equal(p.url(),url);assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[])
  console.log(JSON.stringify({mode,width,height,geometry,bottom,scroll,downloads:downloads.length,closed:!(await shell.count()),writes:0,errors:0}))
  return geometry.filter(x=>!x.inside||!x.clickable).length
 }finally{await p.close()}
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
 try{let blocked=0;for(const [w,h] of cases)blocked+=await run(b,w,h);if(!after)assert.ok(blocked>0,'No actual baseline footer obstruction was reproduced');else assert.equal(blocked,0);console.log('PASS modal geometry',mode,blocked)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
