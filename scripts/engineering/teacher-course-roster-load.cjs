// Run against an isolated production build. All API responses are synthetic and intercepted.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert.ok(['before','after'].includes(mode))
const after = mode === 'after'
const origin='http://127.0.0.1:38951', roster='/teacher/courses/51/students'
const item = (name, n=1) => ({ studentId:n, studentName:name, studentNo:'TEST'+n, averageGrade:85, progress:60, radarArea:100-n })
function data(name) {return {items:[item(name)], total:1, averageGrade:85, averageProgress:60, activeStudents:1,passRate:100}}
const pause=ms=>new Promise(r=>setTimeout(r,ms))
async function until(fn) { for(let i=0;i<500;i++){ if(await fn()) return; await pause(20) } throw Error('condition timed out: '+fn) }
async function main(){
 const bin=(await import(require.resolve('@sparticuz/chromium'))).default
 const browser=await chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true})
 const output=[]
 async function test(name, f){
  const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1380,height:860}})
  page.setDefaultTimeout(10000)
  const errors=[], names=[], lists=[]
  const root=page.locator('main.flex-1'), input=root.locator('input.search-field'), rows=root.locator('tbody tr input[type=checkbox]'), crumb=root.locator('nav a[href="/teacher/courses/51"]')
  const seen=(name)=>root.getByText(name,{exact:true}).first().waitFor()
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(host=>{ if(location.origin===host){localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.EventSource=class{addEventListener(){}close(){}}}}, origin)
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',async route=>{
   const req=route.request(), {origin:host,pathname:p,searchParams:q}=new URL(req.url())
   if(host!==origin) return route.abort()
   if(req.method()!=='GET'){errors.push(req.method()+' '+p);return route.abort()}
   if(!p.startsWith('/api/')){
    const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
    return file.startsWith(dist+path.sep)?route.fulfill({path:file}):route.abort()
   }
   const ok=data=>route.fulfill({json:{code:200,message:'Success',data}})
   if(p==='/api/users/profile')return ok({id:'12',username:'SyntheticTeacher',role:'TEACHER'})
   const bucket=p==='/api/courses/51'?names:p==='/api/teachers/analytics/course/51/students'?lists:null
   if(!bucket)return ok(/unread.*count/i.test(p)?0:[])
   const e={q:Object.fromEntries(q),send:null}
   let wake; const gate=new Promise(r=>wake=r)
   e.send=async(payload,status=200)=>{
    assert.ok(!e.sent);e.sent=true
    const response=page.waitForResponse(r=>r.request()===req)
    wake({payload,status})
    await(await response).finished()
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
   }
   bucket.push(e)
   const {payload,status}=await gate
   return status===200?ok(payload):route.fulfill({status,json:{code:status,message:String(payload)}})
  })
  const open=async()=>{
   await page.goto(origin+roster,{waitUntil:'domcontentloaded'})
   await until(()=>names.length===1)
   await input.waitFor()
   if(after)await until(()=>lists.length===1)
   else assert.equal(lists.length,0)
  }
  try{
   const result=await f({page,root,input,rows,crumb,seen,open,names,lists})
   assert.deepEqual(errors,[])
   assert.ok([...names,...lists].every(e=>e.sent),'all held requests released')
   output.push({name,titleReads:names.length,listQueries:lists.map(e=>e.q),...result})
   console.log(JSON.stringify(output.at(-1)))
  }finally{await page.close()}
 }
 try {
  await test('first-paint',async({open,names,lists,seen,crumb,rows})=>{
   await open()
   if(after){await lists[0].send(data('First Student'));await seen('First Student')}
   const visible=await rows.count()
   assert.equal(visible,after?1:0)
   assert.equal(await crumb.innerText(),'')
   await names[0].send({title:'Synthetic Course'});await seen('Synthetic Course')
   if(!after){await until(()=>lists.length===1);await lists[0].send(data('First Student'))}
   await seen('First Student');assert.deepEqual(lists[0].q,{page:'1',size:'20',sortBy:'radar'})
   return {visibleBeforeTitle:visible}
  })
  await test('search-while-title-pending',async({open,names,lists,input,seen,rows,crumb})=>{
   await open()
   await input.fill('beta')
   await until(()=>after?lists.length===2:names.length===2)
   if(after){await lists[1].send(data('Beta Student'));await seen('Beta Student');await lists[0].send(data('Old Student'))}
   const visible=await rows.count();assert.equal(visible,after?1:0)
   if(!after){await names[1].send({title:'Synthetic Course'});await until(()=>lists.length===1);await lists[0].send(data('Beta Student'));await seen('Beta Student')}
   await names[0].send({title:'Synthetic Course'})
   if(!after){await until(()=>lists.length===2);await lists[1].send(data('Old Student'))}
   assert.equal(await crumb.innerText(),'Synthetic Course');await seen('Beta Student')
   assert.equal(lists[after?1:0].q.search,'beta');assert.equal(names.length,after?1:2)
   await input.fill('gamma');await until(()=>lists.length===3)
   await lists[2].send(data('Gamma Student'));await seen('Gamma Student');assert.equal(names.length,after?1:2)
   return {visibleBeforeTitle:visible}
  })
  for(const failure of ['empty','error']) await test('title-'+failure+'-retry',async({open,names,lists,input,seen,crumb})=>{
   await open();await names[0].send(failure==='empty'?{title:''}:'Fixture name unavailable',failure==='empty'?200:503)
   await until(()=>lists.length===1);await lists[0].send(data('First Student'));await seen('First Student')
   assert.equal(await crumb.innerText(),'');await input.fill('beta')
   await until(()=>names.length===2);await names[1].send({title:'Recovered Title'});await seen('Recovered Title')
   await until(()=>lists.length===2);await lists[1].send(data('Beta Student'));await seen('Beta Student')
  })
  await test('obsolete-list-error',async({open,names,lists,input,seen,page})=>{
   await open();await names[0].send({title:'Synthetic Course'});await until(()=>lists.length===1)
   await input.fill('beta');await until(()=>lists.length===2);await lists[1].send(data('Beta Student'));await seen('Beta Student')
   await lists[0].send('Obsolete simulated roster error',503);await seen('Beta Student')
   assert.equal(await page.getByText('Obsolete simulated roster error',{exact:true}).count(),0)
   await input.fill('gamma');await until(()=>lists.length===3);await lists[2].send('Current simulated roster error',503)
   await page.getByText('Current simulated roster error',{exact:true}).first().waitFor()
   await input.fill('retry');await until(()=>lists.length===4);await lists[3].send(data('Retry Student'));await seen('Retry Student')
  })
  for(const failed of [false,true]) await test('student-detail-'+(failed?'missing-title':'known-title'),async({open,names,lists,root,page,seen,rows})=>{
   await open()
   const view=page.getByRole('button',{name:'查看',exact:true})
   const menu=root.locator('tbody tr').first().locator('td').last().getByRole('button').first()
   if(after){
    await lists[0].send(data('First Student'));await seen('First Student');await menu.click()
    assert.ok(await view.isDisabled())
   }else assert.equal(await rows.count(),0)
   await names[0].send(failed?'Unavailable title':{title:'Synthetic Course'},failed?503:200)
   if(!after){await until(()=>lists.length===1);await lists[0].send(data('First Student'));await seen('First Student');await menu.click()}
   assert.ok(await view.isEnabled());await view.click()
   await page.waitForURL(url=>url.pathname==='/teacher/students/1')
   const params=Object.fromEntries(new URL(page.url()).searchParams)
   assert.deepEqual(params,{name:'First Student',courseId:'51',courseTitle:failed?'':'Synthetic Course'})
   await root.getByRole('heading',{name:/First Student/}).first().waitFor()
   assert.equal(await root.locator('nav a[href="/teacher/courses/51/students"]').count(),failed?0:1)
   return {detail:params}
  })
  await test('key-dialog-separate-read',async({open,names,lists,root,page,seen})=>{
   await open()
   await root.getByRole('button',{name:'设置入课密钥'}).click()
   await until(()=>names.length===2)
   await names[1].send({title:'Not the breadcrumb', requireEnrollKey:true})
   await until(()=>page.locator('input[type=password]').isEnabled())
   await names[0].send({title:'Synthetic Course',requireEnrollKey:false})
   await until(()=>lists.length===1);await lists[0].send(data('First Student'));await seen('First Student')
   assert.ok(await page.locator('input[type=password]').isEnabled())
   await page.getByRole('button',{name:'取消',exact:true}).click()
   await seen('Synthetic Course')
  })
  await test('page-change-and-search-reset',async({open,names,lists,input,root,seen})=>{
   await open();await names[0].send({title:'Synthetic Course'});await until(()=>lists.length===1)
   await lists[0].send({...data('Page One'),total:42});await seen('Page One')
   const next=root.getByTitle('下一页',{exact:true})
   await next.waitFor({state:'visible'});assert.ok(await next.isEnabled())
   assert.equal(await root.locator('.pg-current').innerText(),'1')
   assert.equal(await root.locator('.pg-current + span + span').innerText(),'3')
   await next.focus();await next.press('Enter')
   await until(()=>lists.length===2);assert.equal(lists[1].q.page,'2')
   await input.fill('first');await until(()=>lists.length===3);assert.deepEqual(lists[2].q,{page:'1',size:'20',search:'first',sortBy:'radar'})
   await lists[2].send(data('First New'));await seen('First New')
   await lists[1].send({...data('Old Second Page'),total:42});await seen('First New')
   assert.equal(await root.locator('.pg-current').innerText(),'1')
  })
  await test('leave-with-title-held',async({open,names,lists,root,page})=>{
   await open()
   await root.locator('nav a[href="/teacher/courses"]').click()
   await page.waitForURL(origin+'/teacher/courses');await root.locator('nav a[href="/teacher/courses/51"]').waitFor({state:'detached'})
   const beforeRelease=lists.length
   await names[0].send('Departed simulated title error',503)
   if(!after)await until(()=>lists.length===1)
   await lists[0].send('Departed simulated roster error',503)
   assert.equal(await page.getByText('Departed simulated roster error',{exact:true}).count(),after?0:1)
   assert.equal(await page.getByText('Departed simulated title error',{exact:true}).count(),0)
   return {listsAfterDeparture:lists.length-beforeRelease}
  })
 } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
