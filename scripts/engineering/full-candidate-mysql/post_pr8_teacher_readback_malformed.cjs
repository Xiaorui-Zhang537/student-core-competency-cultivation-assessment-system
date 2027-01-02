// Entry-point usability checks with in-memory synthetic CRUD receipts. No real API or storage.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),origin='http://127.0.0.1:39184'
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
try{
 const p=await b.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
 p.setDefaultTimeout(20000)
 await p.addInitScript(()=>{for(const [k,v] of Object.entries({locale:'en-US',token:'fixture',backgroundLight:'none',backgroundDark:'none'}))localStorage.setItem(k,v);window.EventSource=class{addEventListener(){}close(){}}})
 await p.routeWebSocket('**/*',w=>w.close())
 const errors=[],writes=[],reads=[],gates=[],rows=[{id:'11',courseId:'51',title:'Original fixture',description:'Fixture',status:'draft',dueDate:'2099-01-01 12:00:00',assignmentType:'normal'}]
 p.on('pageerror',e=>errors.push(e.message))
 await p.route('**/*',r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname,method=req.method()
  if(u.origin!==origin){if(method!=='GET')errors.push('outside method');return r.abort()}
  const ok=x=>r.fulfill({json:{code:200,data:x}})
  if(method!=='GET'){
   const key=method+' '+k,body=req.postDataJSON()
   const apply={
    'PUT /api/assignments/11':()=>{assert.equal(body.courseId,'51');assert.equal(body.title,'Edited fixture');Object.assign(rows[0],body);return ok(rows[0])},
    'POST /api/assignments':()=>{assert.equal(body.courseId,'51');assert.equal(body.title,'Created fixture');rows.push({...body,id:'12'});return ok(rows.at(-1))},
    'POST /api/assignments/12/publish':()=>{rows.at(-1).status='published';return r.fulfill({json:{code:200,message:'Success'}})},
    'DELETE /api/assignments/11':()=>{rows.splice(0,1);return r.fulfill({json:{code:200,message:'Success'}})}
   }
   writes.push(key)
   if(!Object.hasOwn(apply,key)){errors.push('unexpected '+key);return r.abort()}
   gates.push(apply[key]);return
  }
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
  const course={id:51,teacherId:12,title:'Fixture course'}
  if(k==='/api/courses')return ok({items:[course],total:1,page:1,size:100,totalPages:1})
  if(k==='/api/courses/51')return ok(course)
  if(k==='/api/assignments'){reads.push(Object.fromEntries(u.searchParams));if(writes.at(-1)==='POST /api/assignments')return ok({items:null,total:2});return ok({items:rows,total:rows.length,page:1,size:10,totalPages:1})}
  return ok(k==='/api/users/profile'?{id:12,role:'TEACHER',username:'Fixture Teacher'}:/unread.*count/i.test(k)?0:[])
 })
 const main=p.locator('main'),headings=main.locator('h3.font-bold'),form=p.locator('#assignmentForm'),submit=p.locator('button[form="assignmentForm"]')
 const checkGate=async(key,formOpen)=>{
  for(let i=0;i<400&&!gates.length;i++)await p.waitForTimeout(20)
  assert.equal(writes.at(-1),key);assert.equal(gates.length,1)
  await main.getByText('Loading assignments...',{exact:true}).waitFor();assert.equal(await headings.count(),0)
  assert.equal(await main.getByRole('button',{name:'Delete',exact:true}).count(),0)
  if(formOpen)assert(await submit.isDisabled(),key+' must disable form')
  await gates.shift()()
 }
 await p.goto(origin+'/teacher/assignments');await main.getByRole('heading',{name:'Original fixture',exact:true}).waitFor()
 await main.getByRole('button',{name:'Edit',exact:true}).click();await form.locator('input[type=text]').fill('Edited fixture');await submit.click()
 await checkGate('PUT /api/assignments/11',true);await form.waitFor({state:'hidden'});await main.getByRole('heading',{name:'Edited fixture',exact:true}).waitFor()
 await main.getByRole('button',{name:'Create Assignment',exact:true}).first().click();await form.locator('input[type=text]').fill('Created fixture');await form.getByRole('button',{name:'+7 days',exact:true}).click()
 await submit.click();await checkGate('POST /api/assignments',true);await checkGate('POST /api/assignments/12/publish',true)
 await form.waitFor({state:'hidden'});await main.getByRole('heading',{name:'Created fixture',exact:true}).waitFor()
 await main.getByRole('button',{name:'Delete',exact:true}).first().click()
 await p.locator('.modal-footer-glass').getByRole('button').last().click();await checkGate('DELETE /api/assignments/11',false)
 await main.getByRole('heading',{name:'Created fixture',exact:true}).waitFor()
 assert.deepEqual(await headings.allInnerTexts(),['Created fixture'])
 assert.deepEqual(writes,['PUT /api/assignments/11','POST /api/assignments','POST /api/assignments/12/publish','DELETE /api/assignments/11'])
 const scopedPage={page:'1',size:'10',courseId:'51'}
 assert.deepEqual(reads,Array(5).fill(scopedPage));assert.deepEqual(errors,[])
 console.log('PASS malformed post-create list cannot lose creation receipt or interrupt publish; later valid read repairs view',JSON.stringify({writes,reads,errors}));await p.close()
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
