// node student-submit-draft-hydration.cjs DIST before|after [--smoke|case ...]
// Isolated compiled student route; no server. All writes, including deliberate post-ready clicks, are intercepted.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [out,mode,...flags]=process.argv.slice(2),dist=path.resolve(out),origin='http://127.0.0.1:39857',after=mode==='after'
assert.ok(['before','after'].includes(mode))
const cases=['hold-sub','hold-teacher','hold-files','hold-grade','stored','empty-omitted','empty-null','warm-null','warm-omitted','http-error','business-error','bad-row','wrong-owner-key','files-error','teacher-error','expired-return','controls','submit-refresh-error']
async function run(b,name){
 assert.ok(cases.includes(name),name)
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce'}),errors=[],reads=[],writes=[],unexpected=[]
 p.setDefaultTimeout(10000)
 const key='/api/assignments/701',sub=key+'/submission',detail='/student/assignments/701/submit',list='/student/assignments'
 const title='Fixture coursework',saved='Authoritative saved response',edit='Student typing before request completed',updated='My new local answer'
 const assignment={id:701,courseId:101,title,assignmentType:'course_bound',status:'published'}
 const file={id:91,originalName:'Portfolio.pdf',fileName:'Portfolio.pdf'}
 const row={id:901,assignmentId:701,status:'DRAFT',content:saved,fileIds:[91]}
 let held=null,subN=0,ownN=0,detailStarted=!name.startsWith('warm-')
 p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){} close(){}}})
 await p.routeWebSocket('**/*',x=>x.close())
 await p.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
  if(u.origin!==origin){unexpected.push(u.origin);return r.abort()}
  if(!k.startsWith('/api/')){if(k===detail)detailStarted=true;const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
  const ok=data=>r.fulfill({json:{code:200,message:'Success',data}})
  const empty=()=>r.fulfill({json:{code:200,message:'Success'}})
  const error=()=>r.fulfill({status:503,json:{message:'Fixture unavailable'}})
  if(m!=='GET'){
   writes.push([m,k,req.postData()]);if(!['controls','submit-refresh-error'].includes(name)||m!=='POST')return r.abort()
   if(k===key+'/draft')return ok(null)
   if(k===key+'/submit')return ok({...row,content:updated,status:'SUBMITTED'})
   return r.abort()
  }
  if(k==='/api/users/profile')return ok({id:12,role:'STUDENT',username:'Fixture'})
  if(k==='/api/students/my-courses/paged')return ok({items:[],total:0})
  if(k==='/api/students/assignments')return ok({items:[assignment],total:1})
  if(k===key){reads.push('assignment');return ok(assignment)}
  if(k===sub){
   if(!detailStarted&&new URL(p.url()).pathname===list){reads.push('warm-sub');return ok({...row,status:'SUBMITTED'})}
   subN++;reads.push('sub');if(name==='submit-refresh-error'&&subN===2)return error()
   if(name==='hold-sub'&&subN===1){held=()=>ok(row);return}
   if(['empty-omitted','warm-omitted'].includes(name))return empty()
   if(['empty-null','warm-null'].includes(name))return ok(null)
   if(subN===1){
    if(name==='http-error')return error()
    if(name==='business-error')return r.fulfill({json:{code:500,message:'Synthetic failure'}})
    if(name==='bad-row')return ok({content:saved})
    if(name==='wrong-owner-key')return ok({...row,assignmentId:703})
   }
   return ok(row)
  }
  if(k==='/api/files/related'){
   const purpose=u.searchParams.get('purpose');assert.ok(['assignment_attachment','submission'].includes(purpose),purpose)
   const own=purpose==='submission';reads.push(own?'own':'teacher')
   if(own)ownN++
   if((own&&name==='hold-files')||(!own&&name==='hold-teacher')){held=()=>ok(own?[file]:[]);return}
   if((!own&&name==='teacher-error')||(own&&ownN===1&&name==='files-error'))return error()
   return ok(own?[file]:[])
  }
  if(k==='/api/files/91/info'){reads.push('info');return ok(file)}
  if(k==='/api/grades/student/12/assignment/701'){
   reads.push('grade')
   const grade=name==='expired-return'?{status:'returned',resubmitUntil:'2001-01-01T00:00:00Z'}:null
   if(name==='hold-grade'){held=()=>ok(grade);return}
   return ok(grade)
  }
  if(k==='/api/ability/student/report/latest-by-context'){reads.push('report');return ok({id:21})}
  return ok(k.includes('count')?0:[])
 })
 const until=async(fn,msg)=>{for(let i=0;i<350;i++){if(await fn())return;await p.waitForTimeout(25)}throw Error(msg+' '+JSON.stringify(reads))}
 const main=p.getByRole('main'),ta=main.locator('textarea').first(),act=n=>main.getByRole('button',{name:n,exact:true}),retry=act('重试')
 const locked=async()=>{assert.equal(await ta.isDisabled(),true);assert.equal(await main.locator('input[type=file]').count(),0);assert.ok(await act('保存草稿').isDisabled());assert.ok(await act('提交作业').isDisabled());if(await act('删除').count())assert.ok(await act('删除').isDisabled());assert.deepEqual(writes,[])}
 try{
  if(!detailStarted){
   await p.goto(origin+list,{waitUntil:'domcontentloaded'});await until(()=>reads.includes('warm-sub'),'warm-cache fetch')
   await main.locator('[role=status] .loading-spinner').waitFor({state:'hidden'})
   await main.getByText(title,{exact:true}).locator('xpath=../../..').getByRole('button').first().click()
   await p.waitForURL(origin+detail);detailStarted=true
  }else await p.goto(origin+detail,{waitUntil:'domcontentloaded'})
  await main.getByRole('heading',{name:title,exact:true}).waitFor()
  if(name.startsWith('hold-')){
   await until(()=>held,'pending gate')
   if(after){await locked()}else{
    assert.ok(!(await ta.isDisabled()))
    if(['hold-sub','hold-teacher'].includes(name)){assert.equal(await ta.inputValue(),'');await ta.fill(edit)}
   }
   await held()
  }
  const bad=['http-error','business-error','bad-row','wrong-owner-key','files-error'].includes(name)
  if(bad&&after){
   await retry.waitFor();await locked()
   assert.equal(await ta.inputValue(),name==='files-error'?saved:'')
   const at=reads.length
   await retry.click()
   await until(async()=>!(await ta.isDisabled()),'after Retry')
   if(name==='files-error')assert.deepEqual(reads.slice(at),['own'])
   else {assert.equal(subN,2);assert.equal(reads.filter(k=>k==='assignment').length,1)}
  }
  await until(()=>reads.includes('report'),'report started')
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const warm=name.startsWith('warm-'),empty=name.startsWith('empty-')||warm
  const oldBlank=['http-error','business-error'].includes(name)
  const expected=empty?(name==='warm-null'&&!after?saved:''):(oldBlank&&!after?'':saved)
  assert.equal(await ta.inputValue(),expected)
  assert.equal(await ta.isDisabled(),name==='expired-return')
  if(name==='expired-return'){assert.equal(await main.locator('input[type=file]').count(),0);assert.equal(await act('提交作业').count(),0)}
  else{assert.equal(await main.locator('input[type=file]').count(),1);await ta.fill(updated);assert.ok(!(await act('保存草稿').isDisabled()));assert.ok(!(await act('提交作业').isDisabled()))}
  if(name==='controls'){
   await act('保存草稿').click();await until(()=>subN===2,'draft refresh')
   await act('提交作业').click();await until(()=>subN===3,'submit refresh')
   assert.equal(writes.length,2);assert.deepEqual(writes.map(x=>x.slice(0,2)),[['POST',key+'/draft'],['POST',key+'/submit']])
   assert.deepEqual(Object.fromEntries(new URLSearchParams(writes[0][2])),{content:updated});assert.deepEqual(JSON.parse(writes[1][2]),{content:updated,fileIds:[91]})
  }else if(name==='submit-refresh-error'){
   const reloaded=p.waitForResponse(r=>r.url().endsWith(sub)&&r.status()===503)
   await act('提交作业').click();await reloaded;await until(()=>subN===2,'failed follow-up GET')
   await main.getByText('作业已提交，等待老师评分。',{exact:true}).waitFor()
   assert.equal(await ta.inputValue(),updated)
   assert.deepEqual(writes.map(x=>x.slice(0,2)),[['POST',key+'/submit']]);assert.deepEqual(JSON.parse(writes[0][2]),{content:updated,fileIds:[91]})
  }else assert.deepEqual(writes,[])
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
  console.log('PASS',mode,name,JSON.stringify({reads,writes:writes.map(x=>x.slice(0,2)),beforeRelease:!held?null:(after?'locked':(name==='hold-sub'||name==='hold-teacher'?'typed then overwritten':'editable'))}))
 }finally{await p.close()}
}
;(async()=>{const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,executablePath:exe||await bin.executablePath(),args:bin?.args})
 try{for(const s of flags.includes('--smoke')?['hold-sub','empty-omitted','http-error']:flags.length?flags:cases)await run(b,s)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
