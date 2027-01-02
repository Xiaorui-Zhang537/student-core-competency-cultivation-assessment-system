// Post-write current-filter and clamped-page regressions. Real compiled UI, local in-memory fixtures and explicit receipt/list gates.
// The successful DELETE deliberately mirrors the server's {code:200,message:"Success"} (Jackson NON_NULL).
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),origin='http://127.0.0.1:39184'
const assignment=(id,title,status='draft')=>({id:String(id),courseId:'51',title,description:'Fixture',status,dueDate:'2099-01-01 12:00:00',assignmentType:'normal'})
const expectedPage=(rows,q)=>{
  const results=rows.filter(x=>(!q.courseId||String(x.courseId)===q.courseId)&&(!q.status||x.status===q.status)&&(!q.keyword||(x.title+' '+x.description).includes(q.keyword)))
  const size=Number(q.size||10),totalPages=Math.ceil(results.length/size)
  // The supplied fixture models PageHelper reasonable:true, with a nonempty result for the clamped page test.
  const page=totalPages?Math.min(Math.max(1,Number(q.page||1)),totalPages):Math.max(1,Number(q.page||1))
  return {items:results.slice((page-1)*size,page*size),total:results.length,page,size,totalPages}
}
async function check(b,caseName){
 const p=await b.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
 p.setDefaultTimeout(15000)
 try{
 await p.addInitScript(()=>{for(const [k,v] of Object.entries({locale:'en-US',token:'fixture',backgroundLight:'none',backgroundDark:'none'}))localStorage.setItem(k,v);window.EventSource=class{addEventListener(){}close(){}}})
 await p.routeWebSocket('**/*',w=>w.close())
 const errors=[],writes=[],reads=[],writeGates=[],readGates=[]
 const rows=caseName==='current'
  ?[assignment(1,'Orbit draft'),assignment(2,'Latest published','published'),assignment(3,'Other published','published')]
  :[...Array.from({length:21},(_,i)=>assignment(i+1,'Orbit '+String(i+1).padStart(2,'0'))),...Array.from({length:6},(_,i)=>assignment(i+22,'Other '+i,'published'))]
 p.on('pageerror',e=>errors.push(e.message))
 let holdLatest=false
 await p.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,method=req.method()
   if(u.origin!==origin){if(method!=='GET')errors.push('outside method');return r.abort()}
   const ok=x=>r.fulfill({json:{code:200,data:x}})
   if(method!=='GET'){
     const id=caseName==='current'?'1':'21',expected='DELETE /api/assignments/'+id
     writes.push(method+' '+k)
     if(writes.at(-1)!==expected||writes.length!==1){errors.push('unexpected write');return r.abort()}
     writeGates.push(()=>{rows.splice(rows.findIndex(x=>x.id===id),1);return r.fulfill({json:{code:200,message:'Success'}})})
     return
   }
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   const course={id:51,teacherId:12,title:'Fixture course'}
   if(k==='/api/courses')return ok({items:[course],total:1,page:1,size:100,totalPages:1})
   if(k==='/api/courses/51')return ok(course)
   if(k==='/api/assignments'){
      const q=Object.fromEntries(u.searchParams),snapshot=expectedPage(rows,q)
      reads.push({q,page:snapshot.page,size:snapshot.size,total:snapshot.total})
      if(holdLatest&&q.keyword==='Latest'&&q.status==='published'){
        const earlier={...snapshot,items:snapshot.items.map(x=>({...x,title:'Latest earlier snapshot'}))}
        readGates.push(()=>ok(earlier));return
      }
      return ok(snapshot)
   }
   return ok(k==='/api/users/profile'?{id:12,role:'TEACHER',username:'Fixture Teacher'}:/unread.*count/i.test(k)?0:[])
 })
 const main=p.locator('main'),headings=main.locator('h3.font-bold'),search=main.locator('input.search-field'),status=main.locator('button.ui-pill--select').nth(1)
 const waitRows=async rows=>p.waitForFunction(t=>JSON.stringify([...document.querySelectorAll('main h3.font-bold')].map(e=>e.innerText))===JSON.stringify(t),rows)
 const waitGate=async gates=>{for(let i=0;i<500&&!gates.length;i++)await p.waitForTimeout(20);assert.equal(gates.length,1)}
 const selectStatus=async text=>{await status.click();await p.locator('.ui-popover-menu').getByRole('button',{name:text,exact:true}).click()}
 const waitRead=predicate=>p.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments'&&predicate(Object.fromEntries(new URL(r.url()).searchParams)))
 const apply=async (label,criteria)=>{const done=waitRead(criteria);await selectStatus(label);await (await done).finished()}
 const openDelete=async()=>{await main.getByRole('button',{name:'Delete',exact:true}).first().click();await p.locator('.modal-footer-glass').getByRole('button').last().click();await waitGate(writeGates);await main.getByText('Loading assignments...',{exact:true}).waitFor()}
 await p.goto(origin+'/teacher/assignments');await main.getByRole('heading',{name:rows[0].title,exact:true}).waitFor()
 await apply('Draft',q=>q.status==='draft')
 let done=waitRead(q=>q.keyword==='Orbit');await search.fill('Orbit');await (await done).finished()
 if(caseName==='current'){
   await waitRows(['Orbit draft']);await openDelete();const marker=reads.length
   // The delete confirmation is closed; filters remain the actual enabled controls while the write response is held.
   // Set status first and wait for that real UI read. Never assume two Playwright actions beat the 300ms search debounce.
   const intermediate={page:'1',size:'10',courseId:'51',keyword:'Orbit',status:'published'}
   await apply('Published',q=>q.keyword==='Orbit'&&q.status==='published')
   holdLatest=true;await search.fill('Latest');await waitGate(readGates)
   assert.deepEqual(reads.at(-1).q,{page:'1',size:'10',courseId:'51',keyword:'Latest',status:'published'})
   const expected={page:'1',size:'10',courseId:'51',keyword:'Latest',status:'published'}
   // The older filter request was issued before the write committed. It cannot supply a post-write snapshot.
   const receiptMarker=reads.length
   holdLatest=false;done=waitRead(q=>q.keyword==='Latest'&&q.status==='published');await writeGates.shift()();await (await done).finished()
   await waitRows(['Latest published']);await readGates.shift()()
   await p.waitForTimeout(380);assert.deepEqual(await headings.allInnerTexts(),['Latest published'])
   assert.equal(await search.inputValue(),'Latest');assert.match(await status.innerText(),/Published/)
   assert.deepEqual(reads.slice(marker).map(x=>x.q),[intermediate,expected,expected])
   assert.deepEqual(reads.slice(receiptMarker).map(x=>x.q),[expected])
   assert.deepEqual(writes,['DELETE /api/assignments/1']);assert.deepEqual(errors,[])
   console.log('PASS held DELETE reads the current filters after receipt and ignores pre-mutation GET',JSON.stringify({reads:reads.slice(marker),rows:await headings.allInnerTexts(),writes,errors}))
 }else{
   await waitRows(rows.slice(0,10).map(x=>x.title))
   const size=main.locator('button.ui-pill--select').nth(2)
   done=waitRead(q=>q.size==='20');await size.click();await p.locator('.ui-popover-menu').getByRole('button',{name:'20',exact:true}).click();await (await done).finished()
   await waitRows(rows.slice(0,20).map(x=>x.title))
   done=waitRead(q=>q.page==='2'&&q.size==='20'&&q.keyword==='Orbit'&&q.status==='draft');await main.locator('button.pg-btn').nth(2).click();await (await done).finished();await waitRows(['Orbit 21'])
   const marker=reads.length;await openDelete()
   // A synthetic concurrent change removes other matches; our confirmed DELETE removes the final one.
   if(caseName==='empty'){for(let i=rows.length-1;i>=0;i--)if(rows[i].status==='draft'&&rows[i].id!=='21')rows.splice(i,1)}
   done=waitRead(q=>q.page==='2'&&q.size==='20'&&q.keyword==='Orbit'&&q.status==='draft')
   await writeGates.shift()();await (await done).finished();await waitRows(caseName==='empty'?[]:rows.slice(0,20).map(x=>x.title))
   await p.waitForTimeout(380)
   assert.deepEqual(reads.slice(marker),[{q:{page:'2',size:'20',courseId:'51',keyword:'Orbit',status:'draft'},page:caseName==='empty'?2:1,size:20,total:caseName==='empty'?0:20}])
   assert.equal(await main.locator('.pg-current').innerText(),'1');assert.match(await size.innerText(),/20/)
   assert.equal(await main.locator('.pg-current + span + span').innerText(),'1')
   assert.equal(await main.locator('button.pg-btn').nth(2).isDisabled(),true)
   assert.deepEqual(writes,['DELETE /api/assignments/21']);assert.deepEqual(errors,[])
   console.log('PASS last-row delete preserves page/size filters and coherent pagination without redundant GET',caseName,JSON.stringify({reads:reads.slice(marker),clamped:{page:await main.locator('.pg-current').innerText(),rows:await headings.count()},writes,errors}))
 }
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
try{for(const n of ['current','page','empty'])await check(b,n)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
