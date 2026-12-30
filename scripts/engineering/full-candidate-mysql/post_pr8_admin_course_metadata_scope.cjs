// Compiled admin course detail, synthetic GETs/blob only, no actual export or private records.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39901', gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const meta=(id=51)=>({id,title:'Fixture course '+id,description:'Course marker '+id})
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',acceptDownloads:true,viewport:{width:1440,height:900}})
 const held=gate(),released=gate(),done=gate(),downloads=[],errors=[],writes=[],reads=[]
 let attempts=0,roster=0,exports=0
 try{
  p.setDefaultTimeout(15000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message));p.on('download',d=>downloads.push(d.suggestedFilename()));await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'){writes.push(req.method()+k);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   reads.push(k);const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(/^\/api\/admin\/courses\/0*51$/.test(k)){
    attempts++
    if(attempts===1){
     if(scenario==='null')return ok(null)
     if(scenario==='wrong')return ok({course:meta(99),activeEnrollments:9})
     if(scenario==='wrapper-null')return ok({...meta(),course:null,activeEnrollments:4})
     if(scenario==='error')return r.fulfill({status:503,json:{message:'Synthetic metadata unavailable'}})
     if(scenario==='flat')return ok(meta())
     if(scenario==='missing')return ok({course:meta()})
     if(scenario==='bad-count')return ok({course:meta(),activeEnrollments:-5})
     if(scenario==='null-count')return ok({course:meta(),activeEnrollments:null})
     if(scenario==='zero'||scenario==='leading')return ok({course:meta(scenario==='zero'?'51':51),activeEnrollments:'0'})
     if(scenario==='pending'){held.resolve();await released.promise;await ok({course:meta(),activeEnrollments:3});done.resolve();return}
    }
    return ok({course:meta(),activeEnrollments:3})
   }
   if(k==='/api/admin/exports/course-data.zip'){
    assert.equal(u.searchParams.get('courseId'),'51');exports++
    if(['export-leave','export-success'].includes(scenario)){if(exports===1){held.resolve();await released.promise}}
    await r.fulfill({contentType:'application/zip',body:Buffer.from('synthetic blob only')});done.resolve();return
   }
   if(/^\/api\/teachers\/analytics\/course\/0*51\/students$/.test(k)){roster++;return ok({items:[],total:0,totalPages:1})}
   if(/^\/api\/teachers\/analytics\/course\/0*51$/.test(k))return ok({totalStudents:0,totalAssignments:0})
   if(k.includes('ability-reports')||k.includes('/admin/courses')||k.includes('lesson-notes'))return ok({items:[],total:0,totalPages:1})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),exportButton=main.getByRole('button',{name:'导出课程ZIP',exact:true}),alert=main.getByRole('alert')
  const count=()=>main.locator('div.text-xs.text-subtle').filter({hasText:/^学生$/}).locator('..').locator('.font-medium').innerText()
  const frame=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const wait=async f=>{for(let i=0;i<500;i++){if(await f())return;await p.waitForTimeout(20)}throw Error('not settled '+scenario)}
  const visible=async(id=51)=>{await main.getByText('Course marker '+id,{exact:true}).waitFor();await wait(()=>roster===1)}
  const leave=async()=>{await main.getByRole('button',{name:'返回',exact:true}).click();await p.waitForURL(u=>u.pathname==='/admin/courses');await frame()}
  await p.goto(origin+'/admin/courses/'+(scenario==='leading'?'0051':'51'),{waitUntil:'domcontentloaded'})
  if(['null','wrong','wrapper-null','error'].includes(scenario)){
   if(after||scenario==='error'){
    await alert.waitFor();assert.equal(await exportButton.isEnabled(),!after)
    assert.equal(roster,0);assert.equal(await main.getByText('Course marker 99',{exact:true}).count(),0)
    await alert.getByRole('button',{name:'重试',exact:true}).click();await visible();assert.equal((await count()).trim(),'3')
    assert.equal(attempts,2);assert.equal(await exportButton.isEnabled(),true)
   }else{
    await wait(()=>roster===1);assert.equal(await exportButton.isEnabled(),true);assert.equal(await alert.count(),0)
    if(scenario==='wrong')await visible(99)
    assert.equal(attempts,1)
   }
  }else if(['export-leave','export-success'].includes(scenario)){
   await visible();await exportButton.click();await held.promise;await frame()
   assert.equal(await exportButton.isEnabled(),!after)
   if(scenario==='export-leave')await leave()
   released.resolve();await done.promise;await frame()
   if(scenario==='export-success'||!after)await wait(()=>downloads.length===1)
   else {await p.waitForTimeout(300);assert.deepEqual(downloads,[])}
   if(downloads.length)assert.deepEqual(downloads,['course_51_all_data.zip'])
   assert.equal(exports,1);assert.equal(attempts,1)
  }else{
   if(scenario==='pending'){await held.promise;assert.equal(await exportButton.isEnabled(),false);released.resolve();await done.promise}
   await visible();const expected=['flat','missing','null-count'].includes(scenario)?(after?'-':'0'):scenario==='bad-count'?after?'-':'-5':['zero','leading'].includes(scenario)?'0':'3'
   assert.equal((await count()).trim(),expected);assert.equal(await exportButton.isEnabled(),true);assert.equal(attempts,1)
  }
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS',mode,scenario,JSON.stringify({attempts,roster,exports,downloads:downloads.length,nonGET:writes.length}))
 }catch(e){console.error(scenario,reads);throw e}
 finally{released.resolve();await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const s of ['pending','zero','leading','flat','missing','bad-count','null-count','null','wrong','wrapper-null','error','export-success','export-leave'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
