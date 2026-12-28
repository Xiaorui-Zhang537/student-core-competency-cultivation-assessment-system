// Exercise the ordinary sidebar button with the report dialog closed. Every
// API request is intercepted; use actual JSZip, html2canvas and jsPDF in-app.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const {inspectPdf} = require('./inspect-export-pdf.cjs')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2])
const Zip = require(process.env.JSZIP_MODULE || require.resolve('jszip', {paths:[path.dirname(dist)]}))
const before = process.argv.includes('--before')
const origin = 'http://127.0.0.1:39708'
const modes = before ? ['valid','viewed'] : (process.argv.includes('--smoke')?['valid','missing','rasterRetry']:['valid','viewed','missing','malformed','existing','rasterRetry','invalidZip','leave'])
const zipPath = '/api/submissions/901/export'
const report = {overall:{final_score:4.5,holistic_feedback:['ARCHIVESTART',...Array(53).fill('Synthetic archive row'),'ARCHIVEEND'].join('\n')}}
const detail = {overall:{final_score:2.5,holistic_feedback:'PAGEONLYREPORT'}}
const blocked = () => {let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
async function fixture(mode) {
  const z = new Zip()
  z.file('meta.json',JSON.stringify({submissionId:901,studentId:15}))
  z.file('submission.txt','Synthetic submission')
  z.file('grade_result.txt','Score: 80/100\nSynthetic feedback')
  if (mode!=='missing') z.file('ai_report.json',mode==='malformed'?'not JSON':JSON.stringify(report))
  z.file('files/附件.bin',Buffer.concat([Buffer.from([0,255,3,4,0,2,128]),Buffer.alloc(128*1024, 0x61)]),{createFolders:false})
  if (mode==='existing') z.file('ai_report.pdf','Synthetic preexisting member to preserve')
  return z.generateAsync({type:'nodebuffer',compression:'DEFLATE',comment:'Synthetic archive metadata'})
}
async function run(browser,mode) {
  const page=await browser.newPage({viewport:{width:1440,height:1050},reducedMotion:'reduce',serviceWorkers:'block'})
  const original=await fixture(mode), calls=[],writes=[],errors=[],downloads=[]
  const hold=blocked(), sent=blocked()
  page.on('pageerror',e=>errors.push(e.message));page.on('download',d=>downloads.push(d))
  try {
    await page.addInitScript(()=>{
      localStorage.setItem('token','fixture'); localStorage.setItem('locale','zh-CN')
      window.EventSource=class{addEventListener(){}removeEventListener(){}close(){}}
      window.zipPaint=[]
      const fill=CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText=function(text,...rest){
        window.zipPaint.push(String(text))
        if(window.failZip && String(text).includes('ARCHIVESTART')) {
          window.failZip=false; window.zipFailureSeen=true; throw Error('Synthetic ZIP raster failure')
        }
        return fill.call(this,text,...rest)
      }
    })
    await page.routeWebSocket('**/*',s=>s.close())
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url()), k=u.pathname
      if(u.origin!==origin)return r.abort()
      if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
      if(!k.startsWith('/api/'))return r.fulfill({path:path.join(dist,path.extname(k)?k:'index.html')}).catch(()=>r.abort())
      calls.push(k)
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(k==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Fixture'})
      if(k==='/api/submissions/901')return ok({id:901,assignmentId:701,studentId:15,studentName:'Fixture student',status:'submitted',content:'Synthetic submission',mbti:'INTJ',avatar:'/fixture-avatar.png'})
      if(k==='/api/assignments/701')return ok({id:701,courseId:51,title:'ZIP fixture',maxScore:100,status:'published'})
      if(k==='/api/submissions/901/grade')return ok(null)
      if(k==='/api/ability/teacher/report/latest'){
        assert.deepEqual(Object.fromEntries(u.searchParams),{studentId:'15',courseId:'51',assignmentId:'701',submissionId:'901'})
        return ok({id:101,rawJson:JSON.stringify(detail)})
      }
      if(k===zipPath){
        if(mode==='leave'){sent.resolve();await hold.promise}
        return r.fulfill({contentType:'application/zip',body:mode==='invalidZip'?Buffer.from('invalid ZIP'):original}).catch(()=>{})
      }
      return ok(/unread.*count/i.test(k)?0:[])
    })
    await page.goto(origin+'/teacher/assignments/701/submissions/901/grade')
    const show=page.getByRole('button',{name:'查看详情',exact:true}), button=page.getByRole('button',{name:'导出提交',exact:true})
    await show.waitFor();await button.waitFor()
    if(mode==='viewed'){
      await show.click();await page.getByRole('dialog').getByText(/PAGEONLYREPORT/).waitFor()
      await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'})
    }
    assert.equal(await page.locator('[data-export-root]').count(),0)
    if(mode==='leave'){
      await button.click();await sent.promise
      await page.locator('.dock-items button').first().click()
      await page.waitForURL(u=>!u.pathname.endsWith('/grade'))
      const received=page.waitForResponse(r=>new URL(r.url()).pathname===zipPath)
      hold.resolve();await received;await page.waitForTimeout(600)
      assert.equal(downloads.length,0)
    } else if(mode==='invalidZip'){
      await button.click()
      await page.getByText(/zip file|central directory/i).first().waitFor()
      assert.equal(downloads.length,0);assert.ok(await button.isEnabled())
    } else {
      const tries=mode==='rasterRetry'?2:1
      for(let i=0;i<tries;i++){
        const injected=mode==='rasterRetry'&&!i
        await page.evaluate(f=>{window.failZip=f;window.zipPaint=[]},injected)
        const [d]=await Promise.all([page.waitForEvent('download'),button.click()])
        assert.equal(d.suggestedFilename(),'submission_901.zip')
        const bytes=await fs.readFile(await d.path())
        const z=await Zip.loadAsync(bytes,{checkCRC32:true}), base=await Zip.loadAsync(original,{checkCRC32:true})
        const added=!before && !injected && ['valid','viewed','rasterRetry'].includes(mode)
        assert.deepEqual(Object.keys(z.files),[...Object.keys(base.files),...(added?['ai_report.pdf']:[])])
        for(const k of Object.keys(base.files)) assert.deepEqual(await z.file(k).async('nodebuffer'),await base.file(k).async('nodebuffer'))
        const paint=await page.evaluate(()=>window.zipPaint.join(''))
        if(added) {
          const pdf=await z.file('ai_report.pdf').async('nodebuffer')
          assert.ok(bytes.length-pdf.length<16*1024,'previously compressed submission attachments expanded')
          const geometry=inspectPdf(pdf,false)
          assert.ok(geometry[1]>2500,'long report clipped')
          assert.ok(paint.includes('ARCHIVESTART') && paint.includes('ARCHIVEEND') && !paint.includes('PAGEONLYREPORT'),paint.slice(-300))
        } else if(!before) assert.deepEqual(bytes,original)
        if(injected) assert.equal(await page.evaluate(()=>window.zipFailureSeen),true)
        assert.equal(await page.locator('[data-export-root], iframe.html2canvas-container, dialog[open]').count(),0)
      }
    }
    assert.equal(calls.filter(k=>k===zipPath).length,mode==='rasterRetry'?2:1)
    assert.equal(calls.filter(k=>k==='/api/ability/teacher/report/latest').length,1)
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log('PASS teacher ZIP '+mode+' '+(before?'baseline: archive PDF missing':'candidate'))
  } finally {hold.resolve();await page.close()}
}

;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox'],headless:true})
  try {for(const mode of modes)await run(browser,mode)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
