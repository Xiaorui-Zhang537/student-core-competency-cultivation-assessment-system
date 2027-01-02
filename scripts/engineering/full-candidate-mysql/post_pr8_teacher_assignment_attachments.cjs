const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2])
const before = process.argv[3] === 'before'
assert(['before','after'].includes(process.argv[3]))
const origin = 'http://127.0.0.1:39181'
const course = {id:'51', teacherId:'12', title:'Fixture course'}
const assignments = ['101','102'].map((id,i)=>({id,courseId:'51',title:i?'Work B':'Work A',status:'draft',dueDate:'2099-05-22 14:30:00'}))
const A={id:901,originalName:'A-file.pdf',fileSize:123}, B={id:902,originalName:'B-file.pdf',fileSize:124}
async function main(){
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
try { for(const mode of ['503','malformed','business','empty','normal','delete-failure','delete-malformed','delete-refresh','delete-stale','leave-delete','save-failure']){
 const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1360,height:900}})
 page.setDefaultTimeout(12000)
 const reads=[],writes=[],errors=[]
 let deleteRelease,deleteStarted=false
 const deleteGate=new Promise(r=>deleteRelease=r)
 const until=async(fn,label)=>{for(let i=0;i<240;i++){if(await fn())return;await page.waitForTimeout(30)}throw Error(mode+' '+label)}
 const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 const form=page.locator('#assignmentForm'),names=()=>form.locator('li .text-sm.truncate').allTextContents()
 const retry=form.getByRole('button',{name:'重试附件',exact:true})
 const del=form.getByRole('button',{name:'删除',exact:true})
 const edit=async n=>{await page.locator('main.flex-1').getByRole('button',{name:'编辑',exact:true}).nth(n).click();await form.waitFor()}
 const failText=form.getByText('附件读取失败，尚未确认最新列表。',{exact:true})
 const confirm=async()=>{await del.first().click();await page.getByRole('button',{name:'确定',exact:true}).last().click();await until(()=>deleteStarted,'delete start')}
 try{
 await page.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.fixtureRejections=[];window.addEventListener('unhandledrejection',e=>window.fixtureRejections.push(e.reason?.message||String(e.reason)));window.EventSource=class{addEventListener(){} close(){}}})
 page.on('pageerror',e=>errors.push(e.message)); await page.routeWebSocket('**/*',ws=>ws.close())
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method()
  if(u.origin!==origin)return route.abort()
  if(!p.startsWith('/api/')){if(m!=='GET')return route.abort();const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html');return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()}
  const ok=data=>route.fulfill({json:{code:200,data}}), bad=()=>route.fulfill({status:503,json:{message:'Fixture unavailable'}})
  if(m!=='GET'){
   writes.push(m+' '+p)
   if(m==='DELETE'&&p==='/api/files/901'){
    deleteStarted=true
    if(mode==='leave-delete')await deleteGate
    if(mode==='delete-failure'&&writes.length===1)return bad()
    if(mode==='delete-malformed'&&writes.length===1)return route.fulfill({json:{status:'unknown'}})
    return ok(null)
   }
   if(m==='PUT'&&p==='/api/assignments/101'&&mode==='save-failure')return bad()
   return route.abort()
  }
  if(p==='/api/users/profile')return ok({id:'12',username:'Fixture Teacher',role:'TEACHER'})
  if(p==='/api/courses')return ok({items:[course],page:1,size:100,total:1,totalPages:1})
  if(p==='/api/courses/51')return ok(course)
  if(p==='/api/assignments')return ok({items:assignments,total:2,page:1,size:10,totalPages:1})
  if(p==='/api/files/related'){
   assert.equal(u.searchParams.get('purpose'),'assignment_attachment')
   const id=u.searchParams.get('relatedId');reads.push(id);const n=reads.length
   if(id==='102')return ok([B])
   if(n===1&&mode==='503')return bad()
   if(n===1&&mode==='malformed')return ok({wrong:[]})
   if(n===1&&mode==='business')return route.fulfill({json:{code:400,message:'Fixture unavailable',data:null}})
   if(mode==='empty')return ok([])
   if(mode==='delete-refresh'&&n===2)return bad()
   if(mode==='delete-stale'&&n===2)return ok([A,B])
   if(n>1&&writes.includes('DELETE /api/files/901'))return ok(['delete-failure','delete-malformed'].includes(mode)&&writes.length===1?[A,B]:[B])
   return ok(mode.startsWith('delete-')?[A,B]:[A])
  }
  return ok(/unread.*count/i.test(p)?0:[])
 })
 await page.goto(origin+'/teacher/assignments',{waitUntil:'domcontentloaded'});await edit(0)
 await until(()=>reads.length===1,'initial read');await frames()
 if(['503','malformed','business'].includes(mode)){
  if(before){await page.waitForTimeout(200);assert.equal(await retry.count(),0)}
  else{await failText.waitFor();assert.deepEqual(await names(),[]);await retry.click();await until(async()=>JSON.stringify(await names())===JSON.stringify([A.originalName]),'recovered');assert.deepEqual(reads,['101','101']);assert.equal(await failText.count(),0)}
 }else if(mode==='empty'){await page.waitForTimeout(200);assert.deepEqual(await names(),[]);assert.equal(await retry.count(),0)}
 else if(mode==='normal'){await until(async()=>JSON.stringify(await names())===JSON.stringify([A.originalName]),'normal');assert.equal(reads.length,1)}
 else if(mode==='save-failure'){
  await until(async()=>names().then(a=>a.length===1),'save attachment')
  await page.locator('button[form=assignmentForm][type=submit]').click();await until(()=>writes.length>0,'failed save');await page.waitForTimeout(250)
  assert.equal(await form.count(),before?0:1);assert.deepEqual(writes,['PUT /api/assignments/101'])
 }else{
  await until(async()=>names().then(a=>a[0]===A.originalName),'delete attachment')
  await confirm()
  if(mode==='leave-delete'){
   await page.getByRole('button',{name:'取消',exact:true}).last().click()
   await form.waitFor({state:'detached'});await edit(1);await until(async()=>JSON.stringify(await names())===JSON.stringify([B.originalName]),'new editor')
   deleteRelease();await page.waitForTimeout(250);assert.deepEqual(await names(),[B.originalName])
   if(!before)assert.deepEqual(reads,['101','102'])
  }else if(['delete-failure','delete-malformed'].includes(mode)){
   await page.waitForTimeout(250);assert.deepEqual(await names(),[A.originalName,B.originalName]);assert.equal(reads.length,before&&mode==='delete-malformed'?2:1)
   if(!before){await form.getByText('未收到删除确认，请先重新读取附件列表。',{exact:true}).waitFor();assert(await del.first().isDisabled());await retry.click();await until(async()=>del.first().isEnabled(),'delete enabled after reread');assert.equal(writes.length,1);assert.equal(reads.length,2);deleteStarted=false;await confirm();await until(async()=>JSON.stringify(await names())===JSON.stringify([B.originalName]),'delete retry');assert.deepEqual(writes,['DELETE /api/files/901','DELETE /api/files/901'])}
  }else{
   await until(()=>reads.length===2,'read after delete');await frames()
   if(!before){await failText.waitFor();assert.deepEqual(await names(),[B.originalName]);assert(await del.isDisabled());await retry.click();await until(()=>reads.length===3,'read only retry');await until(async()=>!(await failText.count()),'read recovered');assert.deepEqual(await names(),[B.originalName]);assert.deepEqual(writes,['DELETE /api/files/901'])}
   else{await page.waitForTimeout(200);assert.equal(await retry.count(),0);assert.deepEqual(await names(),[A.originalName,B.originalName])}
  }
 }
 if(!before){assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>window.fixtureRejections),[])}
 console.log('PASS',before?'before':'after',mode,JSON.stringify({reads,writes,names:await names(),errors:errors.length}))
 }finally{deleteRelease();await page.close()}
} } finally { await browser.close() }
}
main().catch(e=>{console.error(e);process.exitCode=1})
