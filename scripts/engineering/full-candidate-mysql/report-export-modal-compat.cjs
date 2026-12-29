// Synthetic compiled ADMIN and STUDENT routes. Real raster/PNG/JSPDF output.
// node report-export-cleanup.cjs DIST before|after [ADMIN|STUDENT]
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39921'
const title='Fixture Coursework', reportTitle='Fixture Ability Report', feedback='Synthetic evidence paragraph'
const assignment={id:701,courseId:51,title,assignmentType:'course_bound',status:'published'}
const report={id:101,title:reportTitle,assignmentTitle:title,studentId:12,assignmentId:701,submissionId:901,overallScore:4,createdAt:'2022-01-01T12:00:00Z',rawJson:JSON.stringify({overall:{final_score:4,dimension_averages:{moral_reasoning:4,attitude:3,ability:5,strategy:4},holistic_feedback:feedback}})}
const wrapper='body > div[style*="left: -99999px"]'
const pngError='Fixture: deterministic raster failure'
async function run(browser,role){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',acceptDownloads:true}),writes=[],external=[],errors=[],downloads=[]
 p.setDefaultTimeout(45000)
 try{
  await p.addInitScript(({pngError})=>{
   localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture')
   window.EventSource=class{addEventListener(){} close(){}}
   if(window!==window.top)return
   window.exportFailures=0
   const orig=HTMLCanvasElement.prototype.toDataURL
   HTMLCanvasElement.prototype.toDataURL=function(...args){
    if(window.failNextExport && args[0]==='image/png'){
     window.failNextExport=false;window.exportFailures++;throw new Error(pngError)
    }
    return orig.apply(this,args)
   }
  },{pngError})
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.log('browser error',role,m.text().slice(0,300))}})
  p.on('download',d=>downloads.push(d))
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(u.origin!==origin){external.push(u.origin);return r.abort()}
   if(req.method()!=='GET'){writes.push(k);return r.abort()}
   if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
    return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
   }
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role,username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture Course'},activeEnrollments:0})
   if(k==='/api/assignments')return ok({items:[assignment],total:1})
   if(k==='/api/admin/ability-reports')return ok({items:u.searchParams.get('size')==='1'?[]:[report],total:1,totalPages:1})
   if(k==='/api/admin/ability-reports/101')return ok(report)
   if(k==='/api/students/my-courses/paged'||k==='/api/courses')return ok({items:[],page:1,size:10,total:0,totalPages:0})
   if(k==='/api/assignments/701')return ok(assignment)
   if(k==='/api/assignments/701/submission')return ok({id:901,assignmentId:701,status:'GRADED',content:'Synthetic submitted answer',fileIds:[]})
   if(k==='/api/files/related')return ok([])
   if(k==='/api/grades/student/12/assignment/701')return ok({id:1,status:'published',score:95,feedback:'Teacher reviewed'})
   if(k==='/api/ability/student/report/latest-by-context')return ok(report)
   return ok(/count/i.test(k)?0:[])
  })
  console.log('navigate',role);await p.goto(origin+(role==='ADMIN'?'/admin/courses/51?tab=reports':'/student/assignments/701/submit'),{waitUntil:'domcontentloaded'})
  if(role==='ADMIN')await p.getByRole('row').filter({hasText:reportTitle}).getByRole('button',{name:'在线查看',exact:true}).click()
  else await p.getByRole('button',{name:'查看详情',exact:true}).click()
  console.log('opened',role);const shell=p.locator('.modal-shell').filter({has:p.locator('[data-export-root]')})
  await shell.getByText(feedback,{exact:false}).waitFor()
  const gradient=shell.locator('[data-gradient="overall"]').first()
  await gradient.waitFor({state:'visible'})
  const snapshot=()=>shell.locator('[data-gradient]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('style')||''))
  const initial=await snapshot()
  assert.ok(initial.length>0);assert.equal(await p.locator(wrapper).count(),0)
  const click=async ext=>shell.getByRole('button',{name:ext==='pdf'?'导出 PDF':'导出 PNG',exact:true}).click()
  async function downloaded(ext){
   const n=downloads.length, pending=p.waitForEvent('download',{timeout:120000})
   await click(ext)
   const d=await pending;assert.equal(await d.failure(),null)
   assert.equal(d.suggestedFilename(),(role==='ADMIN'?reportTitle:title).replace(/\s+/g,'_')+'.'+ext)
   const v=fs.readFileSync(await d.path());assert.ok(v.length>1000)
   if(ext==='png'){
    assert.equal(v.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
    assert.ok(v.readUInt32BE(16)>100&&v.readUInt32BE(20)>100)
    // Decode the actual downloaded image, not a screenshot; detect white/blank capture.
    const pixels=await p.evaluate(async b64=>{
     const blob=new Blob([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],{type:'image/png'})
     const bmp=await createImageBitmap(blob), canvas=document.createElement('canvas')
     canvas.width=bmp.width;canvas.height=bmp.height
     const c=canvas.getContext('2d');c.drawImage(bmp,0,0);const data=c.getImageData(0,0,canvas.width,canvas.height).data
     let ink=0,samples=0
     for(let i=0;i<data.length;i+=64){samples++;if(data[i+3]>0&&Math.min(data[i],data[i+1],data[i+2])<220)ink++}
     bmp.close();return {ink,samples,width:canvas.width,height:canvas.height}
    },v.toString('base64'))
    assert.ok(pixels.ink/pixels.samples>0.005,JSON.stringify(pixels))
    console.log('decoded real PNG',JSON.stringify(pixels))
   }else{
    assert.equal(v.subarray(0,5).toString(),'%PDF-')
    assert.match(v.toString('latin1'),/\/Type \/Page\b/)
   }
   assert.equal(downloads.length,n+1)
   return v.length
  }
  // PNG must not write export-only gradients into live UI.
  console.log('start PNG',role);const png=await downloaded('png'),postPng=await snapshot();console.log('PNG received',role,png)
  if(after)assert.deepEqual(postPng,initial);else assert.notDeepEqual(postPng,initial)
  // Successful real PDF should always remove its offscreen wrapper.
  console.log('start PDF',role);const pdf=await downloaded('pdf');console.log('PDF received',role,pdf)
  await p.waitForFunction(n=>document.querySelectorAll(n).length===0,wrapper)
  // Inject one deterministic raster failure at the actual browser canvas boundary.
  await p.evaluate(()=>window.failNextExport=true)
  console.log('start fault',role);await click('pdf')
  await p.waitForFunction(()=>window.exportFailures===1)
  await p.waitForFunction(({n,expected})=>document.querySelectorAll(n).length===expected,{n:wrapper,expected:after?0:1})
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const afterFail=await p.locator(wrapper).count()
  assert.equal(afterFail,after?0:1)
  assert.equal(downloads.length,2)
  // Retry via same real UI. No stale wrapper is allowed in the candidate.
  const retry=await downloaded('pdf')
  await p.waitForFunction(({n,expected})=>document.querySelectorAll(n).length===expected,{n:wrapper,expected:after?0:1})
  assert.deepEqual(await snapshot(),after?initial:postPng)
  assert.deepEqual(writes,[]);assert.deepEqual(external,[])
  assert.ok(errors.some(x=>x.includes(pngError)),JSON.stringify(errors))
  assert.deepEqual(errors.filter(x=>!x.includes(pngError)),[])
  await shell.getByRole('button',{name:'关闭',exact:true}).click()
  await shell.waitFor({state:'detached'})
  assert.equal(await p.locator(wrapper).count(),after?0:1)
  console.log('PASS',role,JSON.stringify({png,pdf,retry,liveStylesMutated:JSON.stringify(initial)!==JSON.stringify(postPng),retainedAfterFailure:afterFail,downloads:downloads.length,writes:0,expectedError:errors.length}))
 }finally{await p.close()}
}
;(async()=>{
 const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
 try{for(const role of process.argv[4]?[process.argv[4]]:['ADMIN','STUDENT'])await run(b,role)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
