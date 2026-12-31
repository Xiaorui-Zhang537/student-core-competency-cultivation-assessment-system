// Checks all filtered post-write reads and visible rows. All allowed writes are intercepted in memory.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),origin='http://127.0.0.1:39184'
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
try{
 const p=await b.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
 p.setDefaultTimeout(20000)
 await p.addInitScript(()=>{for(const [k,v] of Object.entries({locale:'en-US',token:'fixture',backgroundLight:'none',backgroundDark:'none'}))localStorage.setItem(k,v);window.EventSource=class{addEventListener(){}close(){}}})
 await p.routeWebSocket('**/*',w=>w.close())
 const errors=[],writes=[],reads=[],gates=[],rows=[{id:'11',courseId:'51',title:'Orbit brief',description:'Fixture',status:'draft',dueDate:'2099-01-01 12:00:00',assignmentType:'normal'}]
 rows.push({...rows[0],id:'22',title:'Unrelated fixture',status:'published'})
 p.on('pageerror',e=>errors.push(e.message))
 await p.route('**/*',r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname,method=req.method()
  if(u.origin!==origin){if(method!=='GET')errors.push('outside method');return r.abort()}
  const ok=x=>r.fulfill({json:{code:200,data:x}})
  if(method!=='GET'){
   const key=method+' '+k
   if(key==='POST /api/files/upload'){
     const payload=req.postDataBuffer().toString()
     assert.match(payload,/filename="synthetic.pdf"/);assert.match(payload,/name="relatedId"\r?\n\r?\n12/)
     assert.match(payload,/assignment_attachment/);writes.push(key);gates.push(()=>ok({id:'77'}));return
   }
   const body=req.postDataJSON()
   const apply={
    'PUT /api/assignments/11':()=>{assert.equal(body.courseId,'51');assert.equal(body.title,'Orbit edited');Object.assign(rows[0],body);return ok(rows[0])},
    'POST /api/assignments':()=>{assert.equal(body.courseId,'51');assert.equal(body.title,'Orbit new');rows.push({...body,id:'12'});return ok(rows.at(-1))},
    'POST /api/assignments/12/publish':()=>{rows.at(-1).status='published';return ok(true)},
    'DELETE /api/assignments/11':()=>{rows.splice(0,1);return ok(true)}
   }
   writes.push(key)
   if(!Object.hasOwn(apply,key)){errors.push('unexpected '+key);return r.abort()}
   gates.push(apply[key]);return
  }
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
  const course={id:51,teacherId:12,title:'Fixture course'}
  if(k==='/api/courses')return ok({items:[course],total:1,page:1,size:100,totalPages:1})
  if(k==='/api/courses/51')return ok(course)
  if(k==='/api/assignments'){
   const q=Object.fromEntries(u.searchParams);reads.push(q)
   const items=rows.filter(x=>(!q.courseId||String(x.courseId)===q.courseId)&&(!q.status||x.status===q.status)&&(!q.keyword||(x.title+' '+x.description).includes(q.keyword)))
   return ok({items,total:items.length,page:1,size:10,totalPages:items.length?1:0})
  }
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
 await p.goto(origin+'/teacher/assignments');await main.getByRole('heading',{name:'Orbit brief',exact:true}).waitFor()
 const search=main.locator('input.search-field'),state=main.locator('button.ui-pill--select').nth(1)
 const applyStatus=async()=>{const response=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments');await state.click();await p.locator('.ui-popover-menu').getByRole('button',{name:'Draft',exact:true}).click();await(await response).finished();await main.getByRole('heading',{name:'Orbit brief',exact:true}).waitFor()}
 const waitFiltered=async expected=>{await p.waitForFunction(t=>JSON.stringify([...document.querySelectorAll('main h3.font-bold')].map(e=>e.innerText))===JSON.stringify(t),expected)}
 const expectFiltered=async(start,expected,count)=>{await form.waitFor({state:'hidden'});await main.getByText('Loading assignments...',{exact:true}).waitFor({state:'hidden'});await waitFiltered(expected);assert.equal(await search.inputValue(),'Orbit');assert.match(await state.innerText(),/Draft/);const refreshes=reads.slice(start);assert.deepEqual(refreshes,Array.from({length:count},()=>({page:'1',size:'10',courseId:'51',keyword:'Orbit',status:'draft'})));return refreshes}
 await applyStatus();await search.fill('Orbit');await p.waitForResponse(r=>new URL(r.url()).searchParams.get('keyword')==='Orbit');await waitFiltered(['Orbit brief']);assert.equal(reads.at(-1).status,'draft')
 let marker=reads.length;const detail={}
 
 await main.getByRole('button',{name:'Edit',exact:true}).click();await form.locator('input[type=text]').fill('Orbit edited');await submit.click()
 await checkGate('PUT /api/assignments/11',true);detail.edit=await expectFiltered(marker,['Orbit edited'],1)
 // Re-select the same status to explicitly reapply the displayed filters; no mutation.
 const reapply=async expected=>{const done=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments');await state.click();await p.locator('.ui-popover-menu').getByRole('button',{name:'Draft',exact:true}).click();await(await done).finished();await waitFiltered(expected)}
 await reapply(['Orbit edited']);marker=reads.length
 await main.getByRole('button',{name:'Create Assignment',exact:true}).first().click();await form.locator('input[type=text]').fill('Orbit new');await form.getByRole('button',{name:'+7 days',exact:true}).click()
 await form.locator('input[type=file]').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic fixture')})
 await submit.click();await checkGate('POST /api/assignments',true)
 for(let i=0;i<400&&!gates.length;i++)await p.waitForTimeout(20)
 assert.equal(writes.at(-1),'POST /api/files/upload');assert.equal(gates.length,1);await gates.shift()()
 await checkGate('POST /api/assignments/12/publish',true)
 detail.createAndPublish=await expectFiltered(marker,['Orbit edited'],2);await reapply(['Orbit edited']);marker=reads.length
 await main.getByRole('button',{name:'Delete',exact:true}).first().click()
 await p.locator('.modal-footer-glass').getByRole('button').last().click();await checkGate('DELETE /api/assignments/11',false)
 detail.delete=await expectFiltered(marker,[],1);await main.getByText('No assignments',{exact:true}).waitFor()
 assert.deepEqual(writes,['PUT /api/assignments/11','POST /api/assignments','POST /api/files/upload','POST /api/assignments/12/publish','DELETE /api/assignments/11'])
 assert.deepEqual(errors,[])
 console.log('PASS synthetic multipart attachment links to confirmed created ID before publish; no changed writes or redundant GET',JSON.stringify({writes,scopedRefreshes:detail,reads,errors}));await p.close()
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
