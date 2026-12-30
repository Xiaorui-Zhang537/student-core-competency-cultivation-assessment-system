// Real compiled SPA and Chromium requests; numbers are captured JS/CSS file bytes and independent
// gzip estimates, not transferSize, time-to-interactive, production-user data or production timings.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),assert=require('node:assert/strict')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const {inspectPdf}=require('./inspect-export-pdf.cjs')
const [bundle,mode,reportFile]=process.argv.slice(2),dist=path.resolve(bundle),after=mode==='after',origin='http://127.0.0.1:39471'
assert(['before','after'].includes(mode)&&reportFile)
const pdfChunk=k=>/\/vendor-jspdf-[^/]+\.js$/.test(k)
const helperChunk=k=>/\/preload-helper-[^/]+\.js$/.test(k)
const sum=a=>a.reduce((o,b)=>o+b,0)
const oneAsset=(m,pred)=>[...m.keys()].filter(pred)
async function open(b,role,route){
 const page=await b.newPage({viewport:{width:1440,height:1050},reducedMotion:'reduce',serviceWorkers:'block',acceptDownloads:true})
 const assets=new Map(),reads=[],errors=[],foreign=[],writes=[]
 page.setDefaultTimeout(18000)
 page.on('pageerror',e=>errors.push(e.message))
 await page.addInitScript(role=>{
   if(role!=='GUEST')localStorage.setItem('token','synthetic-only')
   localStorage.setItem('locale','en-US');localStorage.setItem('themeName','retro')
   window.EventSource=class{static OPEN=1;readyState=1;addEventListener(){}removeEventListener(){}close(){}}
 },role)
 await page.routeWebSocket('**/*',s=>s.close())
 await page.route('**/*',async r=>{
   const q=r.request(),u=new URL(q.url()),k=u.pathname
   if(u.origin!==origin){foreign.push(u.origin);return r.abort()}
   if(q.method()!=='GET'&&!(route==='/student/analysis'&&q.method()==='POST'&&k==='/api/ability/student/dimension-insights')){writes.push(k);return r.abort()}
   if(k.startsWith('/api/')){
     reads.push(k)
     if(route==='/student/analysis'&&k==='/api/students/my-courses/paged')return r.fulfill({json:{code:200,data:{items:[{id:101,title:'Course 101'}],total:1}}})
     if(k==='/api/ability/student/radar')return r.fulfill({json:{code:200,data:{dimensions:['A','B','C','D','E'],studentScores:[36,55,24,30,60],classAvgScores:[51,40,42,52,66]}}})
     const row={id:32,fileName:'report-fixture',finalScore:3.25}
     const data=k==='/api/users/profile'?{id:12,role,username:'Fixture'}:
       k==='/api/ai/grade/history'?{items:[row],total:1}:
       k==='/api/ai/grade/history/32'?{...row,rawJson:JSON.stringify({overall:{final_score:3.25,holistic_feedback:'Synthetic report feedback'}})}:
       k.endsWith('/paged')||/\/api\/(?:chat\/conversations\/my|notifications\/my|chat\/messages)$/.test(k)?{items:[],total:0}:
       /unread.*count/i.test(k)?0:[]
     return r.fulfill({json:{code:200,data}})
   }
   const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
   assert(file.startsWith(dist+path.sep))
   if(q.frame()===page.mainFrame()&&/\.(?:js|css)$/.test(k))assets.set(k,(assets.get(k)||0)+1)
   return r.fulfill({path:file}).catch(()=>r.abort())
 })
 await page.goto(origin+route,{waitUntil:'networkidle'})
 assert.equal(new URL(page.url()).pathname,route)
 return {page,assets,reads,check(){assert.deepEqual(errors,[]);assert.deepEqual(foreign,[]);assert.deepEqual(writes,[])}}
}
async function measure(b,role,route){
 const {page,assets,reads,check}=await open(b,role,route)
 try{
   if(role==='GUEST')await page.locator('form input[type=email]').waitFor()
   else{await page.getByRole('heading',{name:'Find answers first then use the right path'}).waitFor();assert(reads.includes('/api/users/profile'))}
   const preloads=await page.locator('link[rel=modulepreload]').evaluateAll(a=>a.map(x=>new URL(x.href).pathname))
   assert.equal(oneAsset(assets,pdfChunk).length,after?0:1,role+': PDF application request')
   assert.equal(preloads.filter(pdfChunk).length,after?0:1,role+': PDF preload')
   if(after)assert.equal(oneAsset(assets,helperChunk).length,1,role+': tiny helper')
   check()
   const buffers=[...assets.keys()].map(k=>fs.readFileSync(path.join(dist,k)))
   return {files:buffers.length,bytes:sum(buffers.map(a=>a.length)),gzip:sum(buffers.map(a=>zlib.gzipSync(a).length)),
     pdfRequests:oneAsset(assets,pdfChunk).length,reads:reads.sort()}
 }finally{await page.close()}
}
async function downloadReports(b){
 const {page,assets,check}=await open(b,'TEACHER','/teacher/ai-grading/history')
 try{
   await page.locator('tbody tr').first().getByRole('button').first().click()
   await page.locator('[data-export-root="1"]').getByText('Synthetic report feedback').waitFor()
   assert.equal(oneAsset(assets,pdfChunk).length,after?0:1,'opening report without exporting')
   const result={}
   for(const ext of ['pdf','png']){
     // Some draft branches still contain the inherited unsupported-oKLab rasterizer. Observe the
     // real click and classify either a genuine download OR that exact known error, never a timeout.
     const event=new Promise((resolve,reject)=>{
       const cleanup=()=>{clearTimeout(timer);page.off('console',onError);page.off('download',onDownload)}
       const onError=m=>{if(m.type()==='error'&&m.text().includes('unsupported color function "oklab"')){cleanup();resolve(null)}}
       const onDownload=d=>{cleanup();resolve(d)}
       const timer=setTimeout(()=>{cleanup();reject(Error('No report download or known raster error: '+ext))},35000)
       page.on('console',onError);page.on('download',onDownload)
     })
     const [d]=await Promise.all([event,page.getByRole('button',{name:new RegExp(ext,'i')}).click()])
     if(!d)result[ext]='inherited-unsupported-oklab'
     else{
       assert.equal(d.suggestedFilename(),'report-fixture.'+ext)
       const bytes=fs.readFileSync(await d.path())
       if(ext==='pdf')result[ext]=inspectPdf(bytes,true)
       else{assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');result[ext]=[bytes.readUInt32BE(16),bytes.readUInt32BE(20)]}
     }
   }
   const pdfFiles=oneAsset(assets,pdfChunk);assert.equal(pdfFiles.length,1);assert.equal(assets.get(pdfFiles[0]),1)
   check();return {...result,topPagePdfAssetFetches:1}
 }finally{await page.close()}
}
async function downloadRadar(b){
 const {page,assets,check}=await open(b,'STUDENT','/student/analysis')
 try{
   await page.locator('.radar-chart canvas').first().waitFor()
   const [d]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/PNG/i}).first().click()])
   assert.equal(await d.failure(),null);assert.equal(d.suggestedFilename(),'student_radar_101.png')
   const bytes=fs.readFileSync(await d.path());assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
   const dimensions=[bytes.readUInt32BE(16),bytes.readUInt32BE(20)];assert(dimensions.every(x=>x>100));assert(bytes.length>1000)
   assert.equal(oneAsset(assets,pdfChunk).length,after?0:1,'self-contained chart PNG must not request jsPDF')
   check();return dimensions
 }finally{await page.close()}
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:[...JSON.parse(process.env.CHROMIUM_EXTRA_ARGS||'[]'),'--no-sandbox','--disable-dev-shm-usage'],headless:true})
 try{
   const old=after?JSON.parse(fs.readFileSync(reportFile)):null,report={}
   for(const [role,route] of [['GUEST','/auth/forgot-password'],['STUDENT','/student/help'],['TEACHER','/teacher/help']]){
     const measured=await measure(b,role,route);report[role]=measured
     if(after){const prev=old[role];assert.deepEqual(measured.reads,prev.reads);assert(prev.bytes-measured.bytes>300000);assert(prev.gzip-measured.gzip>80000)}
     console.log(JSON.stringify({mode,role,...measured}))
   }
   report.download={history:await downloadReports(b),radarPng:await downloadRadar(b)};console.log(JSON.stringify({mode,download:report.download}))
   if(after)assert.deepEqual(report.download,old.download)
   else fs.writeFileSync(reportFile,JSON.stringify(report))
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
