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
  if(k===sub)return ok({id:901,assignmentId:701,status:name==='failure'?'SUBMITTED':'DRAFT',content:saved,fileIds:[]})
  if(k==='/api/files/related')return ok([])
  if(k==='/api/grades/student/12/assignment/701')return ok(null)
  if(k===report)return ok({id:44})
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
    if(name==='success'){await ta.fill('Local revision while breadcrumb waits');edited=true}
   }else{assert.equal(reads.includes(sub),false);assert.equal(await ta.inputValue(),'')}
   await held.fulfill({status:name==='failure'?503:200,json:name==='failure'?{message:'Synthetic read error'}:{code:200,data:{id:81,title:remote}}})
   if(name!=='failure')await link.getByText(remote,{exact:true}).waitFor()
  }else{assert.equal(await link.count(),0)}
  await until(async()=>reads.some(x=>x.startsWith(report+'?'))&&await ta.inputValue()===(edited?'Local revision while breadcrumb waits':saved))
  if(name==='failure'){assert.equal(await link.innerText(),fallback);assert.equal(await ta.isDisabled(),false)}
  const relevant=reads.filter(x=>x===assignment||x===lesson||x===sub||x.startsWith('/api/files/related?')||x.startsWith('/api/grades/student/')||x.startsWith(report+'?'))
  assert.deepEqual(relevant.map(x=>x.split('?')[0]).sort(),[assignment,...(hasLesson?[lesson]:[]),sub,'/api/files/related','/api/files/related','/api/grades/student/12/assignment/701',report].sort())
  assert.deepEqual(relevant.filter(x=>x.startsWith('/api/files/related')).map(x=>Object.fromEntries(new URL(origin+x).searchParams)),[{purpose:'assignment_attachment',relatedId:'701'},{purpose:'submission',relatedId:'901'}])
  assert.deepEqual(Object.fromEntries(new URL(origin+relevant.find(x=>x.startsWith(report))).searchParams),{submissionId:'901',assignmentId:'701',courseId:'101'})
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS',mode,name,JSON.stringify({submissionBeforeLessonSettled:hasLesson?after:null,targetReads:relevant,writes,errors}))
 }finally{await p.close()}
}
;(async()=>{const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,executablePath:exe||await bin.executablePath(),args:bin?.args});try{for(const s of flags.includes('--smoke')?['success']:['success','failure','standalone','unbound'])await run(b,s)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
