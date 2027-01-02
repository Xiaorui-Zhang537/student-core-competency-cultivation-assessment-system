// Usage: node student-submission-removed-file.cjs <production dist> before|after [case ...]
// Synthetic upload/delete/submit API responses in memory. No real HTTP or student data.
const assert=require('node:assert/strict'),path=require('node:path'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [out,mode,...selected]=process.argv.slice(2),dist=path.resolve(out||'.'),origin='http://127.0.0.1:39213'
assert.ok(out&&['before','after'].includes(mode))
const cases=['numeric','string','last','reject','retry','keep','restored','mixed','uploadPartial']
const allNames=['alpha.txt','beta.txt']
async function run(b,s){
 assert.ok(cases.includes(s))
 const ctx=await b.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}}),p=await ctx.newPage()
 p.setDefaultTimeout(20000)
 const errors=[],unexpected=[],uploads=[],deletes=[],submits=[]
 let ready=false
 p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(o=>{if(location.origin!==o)return;localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.EventSource=class{addEventListener(){} close(){}}},origin)
 await p.routeWebSocket('**/*',ws=>ws.close())
 const file=i=>({id:(s==='string'||(s==='mixed'&&i===1))?String(81+i):81+i,originalName:allNames[i],fileName:allNames[i],fileSize:10})
 const existing={id:901,assignmentId:701,status:'DRAFT',content:'Synthetic answer',fileIds:[81,82]}
 await p.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
  if(u.origin!==origin){unexpected.push(u.origin);return r.abort()}
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
  const ok=(data,status=200)=>r.fulfill({status,json:{code:status,data}})
  if(m==='POST'&&k==='/api/files/upload'){
   const body=req.postDataBuffer().toString(),i=allNames.findIndex(n=>body.includes('filename="'+n+'"'))
   assert.notEqual(i,-1);assert.match(body,/name="purpose"\r\n\r\nsubmission\r\n/);assert.match(body,/name="relatedId"\r\n\r\n701\r\n/)
   uploads.push(i);return s==='uploadPartial'&&i===0?ok(null,503):ok(file(i))
  }
  if(m==='DELETE'&&/^\/api\/files\/(81|82)$/.test(k)){
   deletes.push(Number(k.split('/').pop()));return ok(null,(s==='reject'||s==='retry')&&deletes.length===1?503:200)
  }
  if(m==='POST'&&k==='/api/assignments/701/submit'){submits.push(req.postDataJSON());return ok({...existing,status:'SUBMITTED',fileIds:submits[0].fileIds})}
  if(m!=='GET'){unexpected.push(m+' '+k);return r.abort()}
  if(k==='/api/users/profile')return ok({id:12,role:'STUDENT',username:'Synthetic'})
  if(k==='/api/assignments/701')return ok({id:701,title:'Synthetic homework',assignmentType:'course_bound',courseId:101,status:'published',dueDate:null})
  if(k==='/api/assignments/701/submission')return ok(s==='restored'?existing:null)
  if(k==='/api/files/related')return ok(s==='restored'&&u.searchParams.get('purpose')==='submission'?[file(0),file(1)]:[])
  if(/^\/api\/files\/(81|82)\/info$/.test(k))return ok(file(Number(k.split('/')[3])-81))
  if(k.startsWith('/api/ability/student/report/latest')){ready=true;return ok({id:21,overallScore:0})}
  return ok(k.includes('count')?0:[])
 })
 const rows=n=>p.locator('main span').filter({hasText:new RegExp('^'+n.replace('.','\\.')+'$')})
 const upload=async i=>p.locator('input[type=file]').first().setInputFiles({name:allNames[i],mimeType:'text/plain',buffer:Buffer.from('sample '+i)})
 const remove=async i=>rows(allNames[i]).locator('..').getByRole('button',{name:'删除',exact:true}).click()
 try{
  await p.goto(origin+'/student/assignments/701/submit',{waitUntil:'domcontentloaded'})
  await p.getByRole('heading',{name:'Synthetic homework',exact:true}).waitFor()
  for(let i=0;i<250&&!ready;i++)await p.waitForTimeout(40);assert.ok(ready,'initialization did not settle')
  await p.locator('textarea').fill('Synthetic answer')
  let ids=s==='last'?[0]:[0,1]
  if(s!=='restored'){
   for(const i of ids){if(s==='uploadPartial'&&i===0){const resp=p.waitForResponse(x=>x.url().endsWith('/files/upload')&&x.status()===503);await upload(i);await resp}else{await upload(i);await rows(allNames[i]).waitFor()}}
  }else{for(const i of ids)await rows(allNames[i]).waitFor()}
  const primary=p.getByRole('button',{name:'提交作业',exact:true})
  const removed=s==='uploadPartial'?1:0
  if(s!=='keep'){
   if(s==='reject'||s==='retry'){
    const resp=p.waitForResponse(r=>r.request().method()==='DELETE'&&r.status()===503);await remove(removed);await resp
    await rows(allNames[removed]).waitFor()
   }
   if(s!=='reject'){await remove(removed);await rows(allNames[removed]).waitFor({state:'detached'})}
  }
  const reload=p.waitForResponse(r=>r.url().includes('/assignments/701/submission')); await primary.click()
  await reload
  assert.equal(submits.length,1)
  let expected=s==='uploadPartial'?[82]:ids.map(i=>81+i)
  if(!['keep','reject'].includes(s)&&(mode==='after'||s==='string'))expected=expected.filter(id=>id!==81+removed)
  assert.deepEqual(submits,[{content:'Synthetic answer',fileIds:expected}])
  assert.deepEqual(uploads,s==='restored'?[]:ids);assert.deepEqual(deletes,s==='keep'?[]:s==='retry'?[81,81]:[81+removed]);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
  console.log(JSON.stringify({s,mode,uploads:uploads.map(i=>allNames[i]),deletes,submittedFileIds:expected,errors:0}))
 }catch(e){console.error({s,mode,uploads,deletes,submits,unexpected,errors,main:(await p.locator('main').innerText({timeout:500}).catch(()=>'' )).slice(0,1100)});throw e}finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{for(const s of selected.length?selected:cases)await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
