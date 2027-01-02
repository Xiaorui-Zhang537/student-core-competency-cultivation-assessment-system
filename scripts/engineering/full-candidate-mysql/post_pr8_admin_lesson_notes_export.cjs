// Synthetic normal admin route, exact emitted export filename and bytes, no writes.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),after=process.argv[3]==='after'
const origin='http://127.0.0.1:39691'
const row=mark=>({studentId:1,lessonId:17,studentName:'Synthetic',notes:mark})
const notes='/api/admin/courses/51/lesson-notes',prefix='/api/admin/exports/course-lesson-notes.'
const wait=async f=>{for(let i=0;i<1500;i++){if(await f())return;await new Promise(r=>setTimeout(r,10))}throw Error('timed out')}
const csv=Buffer.from('student,notes\nSynthetic,fixture\n')
const zip=Buffer.from('504b0506000000000000000000000000000000000000','hex')
async function run(b,scenario){
 const p=await b.newPage({reducedMotion:'reduce',serviceWorkers:'block',viewport:{width:1280,height:900},acceptDownloads:true})
 const requests=[],pending=[],exports=[],downloads=[],writes=[],external=[],errors=[]
 let malformed=false
 try{
  p.setDefaultTimeout(20000)
  await p.addInitScript(()=>{
   localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture')
   window.EventSource=class{addEventListener(){}close(){}}
   const open=XMLHttpRequest.prototype.open;window.exportDone=0
   XMLHttpRequest.prototype.open=function(method,url,...rest){
    if(String(url).includes('/admin/exports/course-lesson-notes.'))this.addEventListener('loadend',()=>window.exportDone++,{once:true})
    return open.call(this,method,url,...rest)
   }
  })
  p.on('pageerror',e=>errors.push(e.message));p.on('download',d=>downloads.push(d))
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname
   if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
   if(u.origin!==origin){external.push(k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   requests.push(k+u.search)
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k===notes){
    const q=u.searchParams.get('q')||'Seed'
    if(malformed)return ok({items:[],total:'broken'})
    return ok({items:[row(q+' row')],total:1,totalPages:1})
   }
   if(k.startsWith(prefix)){exports.push({r,format:k.slice(prefix.length),course:u.searchParams.get('courseId'),q:u.searchParams.get('q'),lesson:u.searchParams.get('lessonId')});return}
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Demo course'}})
   if(k==='/api/lessons/course/51')return ok([{id:17,title:'Lesson A'},{id:18,title:'Lesson B'}])
   if(k.includes('/students')||k.includes('/assignments')||k.includes('/ability-reports'))return ok({items:[],total:0,totalPages:1})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),input=main.getByPlaceholder('搜索笔记/姓名/学号')
  const text=s=>main.locator('table').getByText(s,{exact:true})
  const c=main.getByRole('button',{name:'导出CSV',exact:true}),z=main.getByRole('button',{name:'导出ZIP',exact:true})
  const read=async(i,format,q=null)=>{await wait(()=>exports[i]);assert.deepEqual([exports[i].format,exports[i].course,exports[i].q,exports[i].lesson],[format,'51',q,'17'])}
  const finish=async(i,fail=false)=>{const x=exports[i],done=await p.evaluate(()=>window.exportDone)+1;await x.r.fulfill(fail?{status:503,body:'fixture failure'}:{contentType:x.format==='csv'?'text/csv':'application/zip',body:x.format==='csv'?csv:zip});await p.waitForFunction(n=>window.exportDone>=n,done);await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))}
  const verify=async(i,format)=>{await wait(()=>downloads[i]);assert.equal(downloads[i].suggestedFilename(),'course_51_lesson_notes.'+format);assert.deepEqual(fs.readFileSync(await downloads[i].path()),format==='csv'?csv:zip)}
  await p.goto(origin+'/admin/courses/51?tab=content',{waitUntil:'domcontentloaded'});await text('Seed row').waitFor()
  if(scenario==='valid'){
   await c.click();await read(0,'csv');await finish(0);await verify(0,'csv')
   await z.click();await read(1,'zip');await finish(1);await verify(1,'zip')
  }else if(scenario==='duplicate'){
   await c.click();await read(0,'csv')
   // Programmatic clicks on a native disabled button are ignored, as are normal taps.
   await c.evaluate(el=>el.click());await z.evaluate(el=>el.click())
   if(!after){await read(1,'csv');await read(2,'zip')}
   await finish(0);await verify(0,'csv')
   if(!after){await finish(1);await verify(1,'csv');await finish(2);await verify(2,'zip')}
   assert.equal(exports.length,after?1:3)
  }else if(scenario==='filter'){
   await c.click();await read(0,'csv');await input.fill('Next');await text('Next row').waitFor()
   await finish(0);if(!after)await verify(0,'csv')
   else assert.equal(downloads.length,0)
   await z.click();await read(1,'zip','Next');await finish(1);await verify(after?0:1,'zip')
  }else if(scenario==='unmount'){
   await c.click();await read(0,'csv');await main.locator('button[aria-pressed]').filter({hasText:'学生'}).click()
   await input.waitFor({state:'detached'});await finish(0);if(!after)await verify(0,'csv');else assert.equal(downloads.length,0)
  }else if(scenario==='failure'){
   await c.click();await read(0,'csv');await finish(0,true)
   if(after){await text('Seed row').waitFor();await main.getByRole('alert').waitFor()}
   else await text('Seed row').waitFor({state:'detached'})
   await z.click();await read(1,'zip');await finish(1);await verify(0,'zip')
   if(after){await text('Seed row').waitFor();assert.equal(await main.getByRole('alert').count(),0)}
   assert.equal(requests.filter(k=>k.startsWith(notes+'?')).length,1)
  }else if(scenario==='malformed'){
   malformed=true;await input.fill('Bad')
   if(after)await main.getByRole('alert').waitFor()
   else {await main.locator('table td[colspan="5"]').waitFor();assert.equal(await text('Seed row').count(),0)}
   if(after){malformed=false;await main.getByRole('alert').getByRole('button',{name:'重试'}).click();await text('Bad row').waitFor()}
  }
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[])
  console.log(after?'after':'before',scenario,JSON.stringify({exports:exports.map(({format,course,q,lesson})=>[format,course,q,lesson]),downloads:downloads.map(d=>d.suggestedFilename()),notes:requests.filter(k=>k.startsWith(notes+'?')).length,writes,external,errors}))
 }catch(e){console.log('DEBUG',requests,writes,external,errors,await p.locator('body').innerText());throw e}finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']});try{for(const s of process.argv.slice(4).length?process.argv.slice(4):['valid','duplicate','filter','unmount','failure','malformed'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
