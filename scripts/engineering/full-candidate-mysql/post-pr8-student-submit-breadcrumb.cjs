// node student-submit-breadcrumb-read.cjs DIST before|after [--smoke]
// Isolated real page, synthetic GETs only. No server, files or student data.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [out,mode,...flags]=process.argv.slice(2),dist=path.resolve(out),origin='http://127.0.0.1:39856',after=mode==='after'
assert.ok(['before','after'].includes(mode))
async function run(browser,name){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
 p.setDefaultTimeout(12000)
 const reads=[],writes=[],errors=[];let held=null
 const hasLesson=!['standalone','unbound'].includes(name)
 const title='Synthetic assignment',saved='Existing saved response',fallback='Cached lesson name',remote='Fetched lesson name'
 const teacher='Fixture teacher brief.pdf', student='Fixture learner draft.txt', note='Published synthetic competency report'
 const file=(id,originalName)=>({id,originalName,fileName:originalName,fileSize:128,fileType:'application/octet-stream'})
 const published={id:44,studentId:12,submissionId:901,assignmentId:701,courseId:101,isPublished:true,overallScore:4.2,createdAt:'2026-12-01T00:00:00',dimensionScores:JSON.stringify({MORAL_COGNITION:4,LEARNING_ATTITUDE:4,LEARNING_ABILITY:4,LEARNING_METHOD:4,AI_LITERACY:5}),recommendations:note}
 const lesson='/api/lessons/81',assignment='/api/assignments/701',sub=assignment+'/submission',report='/api/ability/student/report/latest-by-context'
 p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','zh-CN');window.EventSource=class{addEventListener(){}close(){}}})
 await p.routeWebSocket('**/*',s=>s.close())
 await p.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname
  if(req.method()!=='GET'){writes.push(req.method()+' '+k);return r.abort()}
  if(u.origin!==origin)return r.abort()
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
  const ok=data=>r.fulfill({json:{code:200,data}})
  reads.push(k+u.search)
  if(k==='/api/users/profile')return ok({id:12,username:'Synthetic',role:'STUDENT'})
  if(k===assignment)return ok({id:701,title,assignmentType:name==='standalone'?'normal':'course_bound',lessonId:name==='unbound'?null:81,lessonTitle:fallback,courseId:101,courseTitle:'Synthetic course',status:'published'})
  if(k===lesson){held=r;return}
  if(k===sub)return ok({id:901,assignmentId:701,status:name==='graded'?'GRADED':name==='failure'?'SUBMITTED':'DRAFT',content:saved,fileIds:[]})
  if(k==='/api/files/related')return ok(u.searchParams.get('purpose')==='assignment_attachment'?[file(70,teacher)]:[file(85,student)])
  if(k==='/api/grades/student/12/assignment/701')return ok(name==='graded'?{score:84,status:'published',feedback:'Checked by fixture teacher'}:null)
  if(k===report)return ok(name==='graded'?published:null)
  return ok(k.includes('count')?0:[])
 })
 const until=async(fn)=>{for(let i=0;i<250;i++){if(await fn())return;await p.waitForTimeout(40)}throw Error('condition timeout '+JSON.stringify(reads))}
 try{
  await p.goto(origin+'/student/assignments/701/submit',{waitUntil:'domcontentloaded'})
  const main=p.getByRole('main'),ta=main.locator('textarea').first(),link=main.locator('nav[aria-label=Breadcrumb] a[href="/student/lessons/81"]')
  await main.getByRole('heading',{name:title,exact:true}).waitFor()
  let edited=false
  if(hasLesson){
   await until(()=>!!held)
   await link.getByText(fallback,{exact:true}).waitFor()
   if(after){await until(async()=>reads.some(x=>x.startsWith(report+'?'))&&await ta.inputValue()===saved)
    await main.getByText(teacher,{exact:true}).first().waitFor()
    await main.getByText(student,{exact:true}).first().waitFor()
    if(name==='graded')await main.getByText(note,{exact:true}).waitFor()
    if(name==='success'){await ta.fill('Local revision while breadcrumb waits');edited=true}
   }else{assert.equal(reads.includes(sub),false);assert.equal(await ta.inputValue(),'')}
   await held.fulfill({status:name==='failure'?503:200,json:name==='failure'?{message:'Synthetic read error'}:{code:200,data:{id:81,title:remote}}})
   if(name!=='failure')await link.getByText(remote,{exact:true}).waitFor()
  }else{assert.equal(await link.count(),0)}
  await until(async()=>reads.some(x=>x.startsWith(report+'?'))&&await ta.inputValue()===(edited?'Local revision while breadcrumb waits':saved))
  await main.getByText(teacher,{exact:true}).first().waitFor()
  await main.getByText(student,{exact:true}).first().waitFor()
  if(name==='graded')await main.getByText(note,{exact:true}).waitFor()
  if(name==='failure'){assert.equal(await link.innerText(),fallback);assert.equal(await ta.isDisabled(),false)}
  const relevant=reads.filter(x=>x===assignment||x===lesson||x===sub||x.startsWith('/api/files/related?')||x.startsWith('/api/grades/student/')||x.startsWith(report+'?'))
  assert.deepEqual(relevant.map(x=>x.split('?')[0]).sort(),[assignment,...(hasLesson?[lesson]:[]),sub,'/api/files/related','/api/files/related','/api/grades/student/12/assignment/701',report].sort())
  assert.deepEqual(relevant.filter(x=>x.startsWith('/api/files/related')).map(x=>Object.fromEntries(new URL(origin+x).searchParams)),[{purpose:'assignment_attachment',relatedId:'701'},{purpose:'submission',relatedId:'901'}])
  assert.deepEqual(Object.fromEntries(new URL(origin+relevant.find(x=>x.startsWith(report))).searchParams),{submissionId:'901',assignmentId:'701',courseId:'101'})
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS',mode,name,JSON.stringify({submissionBeforeLessonSettled:hasLesson?after:null,targetReads:relevant,writes,errors}))
 }finally{await p.close()}
}

// Re-entry from the real list, no programmatic router manipulation; previous
// title response arrives after a new component has rendered newer title/draft.
async function remount(browser){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
 p.setDefaultTimeout(14000)
 const list='/student/assignments',detail=list+'/701/submit',lesson='/api/lessons/81',assignment='/api/assignments/701',sub=assignment+'/submission'
 const report='/api/ability/student/report/latest-by-context',grade='/api/grades/student/12/assignment/701'
 const a={id:701,title:'Fixture remount assignment',assignmentType:'course_bound',lessonId:81,lessonTitle:'Cached lesson',courseId:101,courseTitle:'Fixture course',status:'published',maxScore:100}
 const records=[[],[]], errors=[],writes=[];let round=0,held=null
 p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','zh-CN');window.EventSource=class{addEventListener(){}close(){}}})
 await p.routeWebSocket('**/*',s=>s.close())
 await p.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname
  if(req.method()!=='GET'){writes.push(req.method()+' '+k);return r.abort()}
  if(u.origin!==origin)return r.abort()
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
  const ok=data=>r.fulfill({json:{code:200,data}})
  if(k==='/api/users/profile')return ok({id:12,username:'Synthetic',role:'STUDENT'})
  if(k==='/api/students/assignments')return ok({items:[a],total:1})
  if(k==='/api/students/my-courses/paged')return ok({items:[],total:0})
  if(k===assignment){round++; assert.ok(round<=2,round)}
  const current=new URL(p.url()).pathname===detail
  if(current&&round&&([assignment,lesson,sub,grade,report,'/api/files/related'].includes(k)))records[round-1].push(k+u.search)
  if(k===assignment)return ok(a)
  if(k===lesson){
   if(round===1){held=r;return}
   return ok({id:81,title:'Fresh lesson title'})
  }
  if(k===sub)return ok(current?{id:901,assignmentId:701,status:'DRAFT',content:round===1?'Old saved response':'Fresh saved response',fileIds:[]}:null)
  if(k===grade||k===report)return ok(null)
  return ok(k.includes('count')?0:[])
 })
 const until=async(fn)=>{for(let i=0;i<350;i++){if(await fn())return;await p.waitForTimeout(35)}throw Error('remount condition timeout '+JSON.stringify(records))}
 const main=p.getByRole('main'),ta=main.locator('textarea').first(),link=main.locator('nav[aria-label=Breadcrumb] a[href="/student/lessons/81"]')
 const open=async()=>{const row=main.getByText(a.title,{exact:true}).locator('xpath=../../..');await main.locator('[role=status] .loading-spinner').waitFor({state:'hidden'});await row.getByRole('button').first().click();await p.waitForURL(origin+detail)}
 const expected=[assignment,lesson,sub,'/api/files/related','/api/files/related',grade,report]
 function verify(reads){
  assert.deepEqual(reads.map(x=>x.split('?')[0]),expected)
  assert.deepEqual(Object.fromEntries(new URL(origin+reads.find(x=>x.startsWith(report))).searchParams),{submissionId:'901',assignmentId:'701',courseId:'101'})
  assert.deepEqual(reads.filter(x=>x.startsWith('/api/files/related')).map(x=>Object.fromEntries(new URL(origin+x).searchParams)),[{purpose:'assignment_attachment',relatedId:'701'},{purpose:'submission',relatedId:'901'}])
 }
 try{
  await p.goto(origin+list,{waitUntil:'domcontentloaded'});await main.getByText(a.title,{exact:true}).waitFor();await open()
  await until(()=>!!held);await link.getByText('Cached lesson',{exact:true}).waitFor()
  if(after){await until(async()=>records[0].some(x=>x.startsWith(report+'?'))&&await ta.inputValue()==='Old saved response');verify(records[0])}
  else{assert.deepEqual(records[0],[assignment,lesson]);assert.equal(await ta.inputValue(),'')}
  await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+list);await main.locator('input.search-field').waitFor()
  await main.getByText(a.title,{exact:true}).waitFor();await open();await link.getByText('Fresh lesson title',{exact:true}).waitFor()
  await until(async()=>records[1].some(x=>x.startsWith(report+'?'))&&await ta.inputValue()==='Fresh saved response')
  verify(records[1]);await ta.fill('Local edit on remounted page')
  const count=records[1].length
  await held.fulfill({json:{code:200,data:{id:81,title:'Stale lesson title'}}})
  await p.waitForTimeout(350)
  assert.equal(await link.innerText(),'Fresh lesson title')
  assert.equal(await ta.inputValue(),'Local edit on remounted page')
  assert.equal(records[1].length,count);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS',mode,'remount',JSON.stringify({records,writes,errors}))
 }finally{await p.close()}
}
// The current store swallows assignment HTTP errors, so unsupported old IDs
// already follow the not-found/list fallback in both trees. Keep that actual
// contract (do not invent a grade/submission redirect the baseline cannot do).
async function invalidLegacy(browser){
 const p=await browser.newPage({serviceWorkers:'block'}),reads=[],writes=[],errors=[]
 p.setDefaultTimeout(12000);p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','zh-CN');window.EventSource=class{addEventListener(){}close(){}}})
 await p.routeWebSocket('**/*',s=>s.close())
 await p.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname
  if(req.method()!=='GET'){writes.push(req.method()+' '+k);return r.abort()}
  if(u.origin!==origin)return r.abort()
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
  const ok=data=>r.fulfill({json:{code:200,data}})
  reads.push(k)
  if(k==='/api/users/profile')return ok({id:12,username:'Synthetic',role:'STUDENT'})
  if(k==='/api/assignments/777')return r.fulfill({status:404,json:{message:'Synthetic assignment not found'}})
  if(k==='/api/students/assignments'||k==='/api/students/my-courses/paged')return ok({items:[],total:0})
  return ok(k.includes('count')?0:[])
 })
 try{
  await p.goto(origin+'/student/assignments/777/submit',{waitUntil:'domcontentloaded'})
  await p.waitForURL(origin+'/student/assignments');await p.getByRole('main').locator('input.search-field').waitFor()
  assert.deepEqual(reads.filter(k=>k==='/api/assignments/777'||k==='/api/grades/777'||k==='/api/submissions/777'||k==='/api/assignments/777/submission'),['/api/assignments/777'])
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS',mode,'legacy-missing',JSON.stringify({reads,writes,errors}))
 }finally{await p.close()}
}
;(async()=>{const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,executablePath:exe||await bin.executablePath(),args:bin?.args});try{for(const s of flags.includes('--smoke')?['success']:['success','failure','standalone','unbound','graded'])await run(b,s);if(!flags.includes('--smoke')){await remount(b);await invalidLegacy(b)}}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
