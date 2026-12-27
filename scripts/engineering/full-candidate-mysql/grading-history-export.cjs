// Synthetic, GET-only report routes. Inspect the actual downloaded report, not just the suffix.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const {inflateSync} = require('node:zlib')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2])
const origin = 'http://127.0.0.1:39702'
const feedback = 'Synthetic report feedback'
const probeError = 'Synthetic report raster failure'

function inspectPdf(bytes, landscape) {
  const text = bytes.toString('latin1')
  assert.ok(text.startsWith('%PDF-'))
  assert.equal((text.match(/\/Type \/Page\b/g) || []).length, 1)
  const [, x, y] = text.match(/\/MediaBox\s*\[\s*0(?:\.0*)?\s+0(?:\.0*)?\s+([\d.]+)\s+([\d.]+)\s*\]/) || []
  const width = Number(x), height = Number(y)
  assert.ok(width > 0 && height > 0)
  assert.equal(width > height, landscape)
  // The jsPDF page's compressed drawing stream must paint a non-empty
  // embedded PNG within the page; portrait MediaBox + landscape image fails.
  const ref = text.match(/\/Contents\s+(\d+)\s+0\s+R/)[1]
  const stream = text.match(new RegExp('(?:^|\\n)' + ref + ' 0 obj\\s*<<([^>]+)>>\\s*stream\\r?\\n'))
  assert.ok(stream)
  const start = stream.index + stream[0].length
  const length = Number(stream[1].match(/\/Length\s+(\d+)/)[1])
  const data = bytes.subarray(start, start + length)
  const ops = (stream[1].includes('FlateDecode') ? inflateSync(data) : data).toString('latin1')
  const image = ops.match(/([\d.]+) 0 0 ([\d.]+) (-?[\d.]+) (-?[\d.]+) cm\s*\/I\d+ Do/)
  assert.ok(image, 'missing image drawing command')
  const [, w, h, left, bottom] = image.map(Number)
  assert.ok(w > 0 && h > 0 && left >= -0.01 && bottom >= -0.01)
  assert.ok(left + w <= width + 0.01 && bottom + h <= height + 0.01, 'cropped PDF image')
  assert.ok(w * h / (width * height) > 0.98, 'report does not fill the expected one-page PDF')
  assert.match(text,/\/Subtype \/Image/)
  return [width,height]
}

async function inspectPng(page, bytes, landscape) {
  const result = await page.evaluate(async b64 => {
    const data = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    const image = await createImageBitmap(new Blob([data], {type:'image/png'}))
    const c = document.createElement('canvas')
    c.width = image.width; c.height = image.height
    const ctx = c.getContext('2d')
    ctx.drawImage(image,0,0)
    const pixels = ctx.getImageData(0,0,c.width,c.height).data
    let ink = 0, paper = 0, green = 0, bottomInk = 0
    for (let i=0; i<pixels.length; i+=4) {
      const r=pixels[i], g=pixels[i+1], b=pixels[i+2]
      if (pixels[i+3] <= 230) continue
      if (Math.max(r,g,b) < 155) {
        ink++
        if (i > pixels.length*0.8) bottomInk++
      }
      if (Math.min(r,g,b) > 220) paper++
      if (g > r+50 && g > b+8) green++
    }
    image.close()
    return [c.width,c.height,ink,paper,green,bottomInk]
  },bytes.toString('base64'))
  assert.ok(result[0]>100 && result[1]>100 && result[2]>100,'blank or invalid report')
  assert.ok(result[3]>1000 && result[4]>500,'missing report background or overall-score bar')
  assert.equal(result[0] > result[1], landscape)
  if (!landscape) assert.ok(result[5]>200,'bottom of long report is blank')
  return result
}

async function scenario(browser, {dark, lines=1, compact=false, controlsOnly=false}) {
  const report = Array.from({length:lines}, (_,i)=>feedback+' '+(i+1)).join('\n')
  const page = await browser.newPage({viewport:compact?{width:375,height:640}:{width:1440,height:1050},serviceWorkers:'block'})
  page.setDefaultTimeout(20000)
  try {
    const errors=[], writes=[]
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(({dark})=>{
      localStorage.setItem('token','synthetic'); localStorage.setItem('locale','zh-CN')
      localStorage.setItem('themeName', dark?'dracula':'retro')
      window.EventSource=class{static OPEN=1;readyState=1;addEventListener(){}removeEventListener(){}close(){}}
    },{dark})
    await page.emulateMedia({reducedMotion:'reduce',colorScheme:dark?'dark':'light'})
    await page.routeWebSocket('**/*', s=>s.close())
    await page.route('**/*', async r=>{
      const u=new URL(r.request().url()), p=u.pathname
      if (u.origin!==origin) return r.abort()
      if (!p.startsWith('/api/')) return r.fulfill({path:path.join(dist,path.extname(p)?p:'index.html')}).catch(()=>r.abort())
      if (r.request().method()!=='GET') { writes.push(p); return r.abort() }
      const ok=data=>r.fulfill({json:{code:200,data}})
      if (p==='/api/users/profile') return ok({id:12,role:'TEACHER',username:'Fixture'})
      const row={id:32,fileName:'report-fixture',finalScore:3.25}
      if (p==='/api/ai/grade/history') return ok({total:1,items:[row]})
      if (p==='/api/ai/grade/history/32') return ok({...row,rawJson:JSON.stringify({overall:{final_score:3.25,holistic_feedback:report}})})
      if (/\/api\/(?:chat\/conversations\/my|notifications\/my|chat\/messages)$/.test(p))return ok({items:[],total:0})
      return ok(/unread.*count/.test(p)?0:[])
    })
    await page.goto(origin+'/teacher/ai-grading/history')
    const opener=page.locator('tbody tr').first().getByRole('button').first()
    await opener.click()
    const root=page.locator('[data-export-root="1"]')
    await root.getByText(new RegExp(feedback)).waitFor()
    assert.equal(await page.locator('html').getAttribute('data-theme'),dark?'dracula':'retro')
    const dialog=page.getByRole('dialog',{name:'report-fixture'})
    assert.ok(await dialog.evaluate(d=>d.contains(document.activeElement)),'focus did not enter report')
    await opener.evaluate(b=>b.focus())
    assert.ok(await dialog.evaluate(d=>d.contains(document.activeElement)),'background received focus')
    const actions=dialog.locator('.modal-footer-glass button')
    const hit=button=>button.evaluate(b=>{
      const r=b.getBoundingClientRect()
      return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    })
    assert.equal(await actions.count(),4)
    for (const action of await actions.all()) assert.ok(await hit(action),'footer button covered or offscreen')

    const scroller=root.locator('..')
    if (lines>1) {
      const bottom=await scroller.evaluate(n=>n.scrollHeight-n.clientHeight)
      assert.ok(bottom>100,'long report should require scrolling')
      await scroller.hover()
      await page.mouse.wheel(0,bottom+100)
      await page.waitForFunction(n=>n.scrollTop>=n.scrollHeight-n.clientHeight-2,await scroller.elementHandle())
      assert.ok(await hit(actions.nth(1)),'PNG covered after scrolling')
    }
    // Starting at the header, Tab must reach the actions in DOM order, not the page behind them.
    await dialog.locator('.modal-header button').focus()
    for (const action of await actions.all()) {
      // Chromium may include the body scroll area itself in the sequential tab order.
      for (let i=0;i<2;i++) {
        await page.keyboard.press('Tab')
        if (await action.evaluate(n=>n===document.activeElement)) break
      }
      assert.ok(await action.evaluate(n=>n===document.activeElement),'footer skipped by keyboard')
    }

    const finish=async()=>{
      if (compact) await actions.last().click()
      else await page.keyboard.press('Escape')
      await dialog.waitFor({state:'detached'})
      assert.ok(await opener.evaluate(n=>n===document.activeElement),'opener lost focus on close')
      assert.ok(await hit(opener),'closed report is still intercepting pointer input')
      if (!compact) {
        const home=page.locator('.dock-items button').first()
        assert.ok(await hit(home),'dock is still covered after report closes')
        await home.click()
        await page.waitForURL(u=>u.pathname!=='/teacher/ai-grading/history')
      }
      assert.deepEqual(writes,[])
      assert.deepEqual(errors,[])
    }
    if (controlsOnly) {
      await finish()
      console.log('PASS report controls',JSON.stringify({dark,lines,compact}))
      return
    }
    // A different owner may have an active render. Never remove that iframe.
    await page.evaluate(()=>{
      const frame=document.createElement('iframe');frame.className='html2canvas-container';
      frame.id='other-export';frame.hidden=true;document.body.append(frame)
    })
    const snapshot = async()=>root.evaluate(n=>n.outerHTML)
    const original=await snapshot()
    const click=ext=>page.getByRole('button',{name:new RegExp(ext,'i')}).click()
    const get=async(ext)=>{
      const [d]=await Promise.all([page.waitForEvent('download',{timeout:30000}),click(ext)])
      assert.equal(d.suggestedFilename(),'report-fixture.'+ext)
      return fs.readFile(await d.path())
    }
    const clean=async()=>{
      assert.deepEqual(await page.locator('iframe.html2canvas-container').evaluateAll(frames=>frames.map(f=>f.id)),['other-export'])
      assert.equal(await root.count(),1)
      assert.equal(await snapshot(),original)
    }
    if (!dark) {
      // Fail a single text paint in the renderer, *after* its private clone is created.
      await page.evaluate(msg=>{
        const p=CanvasRenderingContext2D.prototype, saved=p.fillText
        p.fillText=function(...args){p.fillText=saved;throw new Error(msg)}
      },probeError)
      const error=page.waitForEvent('console',{predicate:c=>c.type()==='error' && c.text().includes(probeError),timeout:10000})
      await click('pdf'); await error; await clean()
    }
    const landscape = lines===1
    const png=await inspectPng(page,await get('png'),landscape);
    // The PNG must include the full report, not just the visible part of the scroller.
    const reportHeight=await root.evaluate(n=>n.getBoundingClientRect().height)
    assert.ok(Math.abs(png[1]-reportHeight*2)<=2,'PNG clipped to viewport'); await clean()
    const pdf=inspectPdf(await get('pdf'),landscape); await clean()
    assert.ok(Math.abs((pdf[1]/pdf[0])/(png[1]/png[0])-1)<0.02,'PDF truncated compared with full PNG')
    const [d]=await Promise.all([page.waitForEvent('download'),actions.first().press('Enter')])
    assert.equal(d.suggestedFilename(),'report-fixture.txt')
    const text=await fs.readFile(await d.path(),'utf8')
    assert.match(text,/总体评分: 3.25\/5/)
    assert.ok(text.includes(report),'TXT missing report lines')
    await finish()
    console.log('PASS actual teacher history '+(dark?'tall':'wide')+' export',JSON.stringify({png,pdf,expectedInjectedFailure:!dark}))
  } finally { await page.close() }
}

// Exercise the admin course, graded student and teacher grading report viewers: rendering must not add CSS to the open
// score bar, and a failed PDF render must not leave a second report in body.
async function courseReport(browser,before,role,lines=1,{compact=false,expectCovered=false}={}) {
  const student=role==='STUDENT', grading=role==='TEACHER'
  const label=student?'Student report':grading?'Teacher report':'Admin report'
  assert.ok(student || grading || role==='ADMIN')
  const report=lines===1?feedback:Array.from({length:lines},(_,i)=>feedback+' '+(i+1)).join('\n')
  const page=await browser.newPage({viewport:compact?{width:375,height:640}:{width:1440,height:1050},serviceWorkers:'block',reducedMotion:'reduce'})
  try {
    const writes=[],errors=[],detailReads=[]
    await page.addInitScript(()=>{
      localStorage.setItem('token','fixture'); localStorage.setItem('locale','zh-CN')
      window.EventSource=class{addEventListener(){}removeEventListener(){}close(){}}
    })
    page.on('pageerror',e=>errors.push(e.message))
    await page.routeWebSocket('**/*',s=>s.close())
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url()),k=u.pathname
      if (u.origin!==origin) return r.abort()
      if (r.request().method()!=='GET') {writes.push(k);return r.abort()}
      if (!k.startsWith('/api/')) return r.fulfill({path:path.join(dist,path.extname(k)?k:'index.html')}).catch(()=>r.abort())
      const ok=data=>r.fulfill({json:{code:200,data}})
      if (k==='/api/users/profile') return ok({id:12,role,username:'Fixture'})
      if (grading) {
        if (k==='/api/submissions/901') return ok({id:901,assignmentId:701,studentId:15,studentName:'Fixture student',status:'submitted',content:'Synthetic submission',mbti:'INTJ',avatar:'/fixture-avatar.png'})
        if (k==='/api/assignments/701') return ok({id:701,courseId:51,title:label,maxScore:100,status:'published'})
        if (k==='/api/submissions/901/grade') return ok(null)
        if (k==='/api/ability/teacher/report/latest') {
          assert.deepEqual(Object.fromEntries(u.searchParams),{studentId:'15',courseId:'51',assignmentId:'701',submissionId:'901'})
          detailReads.push(101)
          return ok({id:101,rawJson:JSON.stringify({overall:{final_score:3.25,holistic_feedback:report}})})
        }
        return ok(/unread.*count/i.test(k)?0:[])
      }
      if (student) {
        if (k==='/api/assignments/701') return ok({id:701,courseId:51,title:label,status:'published'})
        if (k==='/api/assignments/701/submission') return ok({id:901,assignmentId:701,status:'GRADED',content:'Synthetic submission'})
        if (k==='/api/grades/student/12/assignment/701') return ok({id:1,score:80,status:'graded'})
        if (k==='/api/ability/student/report/latest-by-context') {
          assert.deepEqual(Object.fromEntries(u.searchParams),{submissionId:'901',assignmentId:'701',courseId:'51'})
          detailReads.push(101)
          return ok({id:101,title:label,createdAt:'2022-01-01',overallScore:3.25,
            rawJson:JSON.stringify({overall:{final_score:3.25,holistic_feedback:report}})})
        }
        if (k==='/api/ability/student/report/latest') throw new Error('unexpected unscoped report fallback')
        return ok(/unread.*count/i.test(k)?0:[])
      }
      if (k==='/api/admin/courses/51') return ok({course:{id:51,title:'Course'},activeEnrollments:0})
      if (k==='/api/assignments') return ok({items:[{id:1,title:'Fixture Assignment'}]})
      const row={id:101,title:'Admin report',studentId:15,assignmentId:1,createdAt:'2022-01-01'}
      if (k==='/api/admin/ability-reports') return ok({items:u.searchParams.get('size')==='1'?[]:[row],total:1,totalPages:1})
      if (k==='/api/admin/ability-reports/101') {
        detailReads.push(101)
        return ok({...row,assignmentTitle:'Fixture Assignment',rawJson:JSON.stringify({overall:{final_score:3.25,holistic_feedback:report}})})
      }
      return ok(/unread.*count/i.test(k)?0:[])
    })
    const route=student?'/student/assignments/701/submit':grading?'/teacher/assignments/701/submissions/901/grade':'/admin/courses/51?tab=reports'
    await page.goto(origin+route)
    const open=student || grading?page.getByRole('button',{name:'查看详情',exact:true}):
      page.getByRole('row').filter({hasText:label}).getByRole('button',{name:'在线查看',exact:true})
    await open.waitFor()
    const initialRoots=await page.locator('[data-export-root]').count()
    await open.click()
    const shell=page.locator('.modal-shell').filter({has:page.locator('[data-export-root]')})
    const root=shell.locator('[data-export-root]')
    await root.getByText(feedback,{exact:false}).waitFor()
    const actions=shell.locator('.modal-footer-glass button')
    const hit=button=>button.evaluate(b=>{
      const r=b.getBoundingClientRect(), at=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
      return {ok:b.contains(at), dock:!!at?.closest('.dock, .dock-items'), x:r.x+r.width/2,y:r.y+r.height/2}
    })
    if ((student || grading) && lines>1) {
      assert.equal(await actions.count(),4)
      const hits=await Promise.all((await actions.all()).map(hit))
      if (expectCovered) {
        assert.ok(hits.every(h=>!h.ok && h.dock),'expected old navigation overlap')
        const click=await actions.nth(1).click({timeout:1500}).then(()=>true,e=>{
          assert.match(e.message,/intercepts pointer events/);return false
        })
        assert.equal(click,false,'PNG pointer unexpectedly reached the old footer')
        console.log('PASS reproduced '+role.toLowerCase()+' dock overlap',JSON.stringify(hits))
        return
      }
      assert.ok(hits.every(h=>h.ok),'report footer covered')
      const dialog=page.getByRole('dialog',{name:await shell.locator('.modal-header h3').innerText(),exact:true})
      assert.ok(await dialog.evaluate(d=>d.matches(':modal') && d.contains(document.activeElement)))
      await open.evaluate(b=>b.focus())
      assert.ok(await dialog.evaluate(d=>d.contains(document.activeElement)),'background received focus')
      const body=root.locator('..')
      const bottom=await body.evaluate(n=>n.scrollHeight-n.clientHeight)
      assert.ok(bottom>100,'long report not scrollable')
      await body.hover();await page.mouse.wheel(0,bottom+100)
      await page.waitForFunction(n=>n.scrollTop>=n.scrollHeight-n.clientHeight-2,await body.elementHandle())
      await shell.locator('.modal-header button').focus()
      for (const button of await actions.all()) {
        for (let i=0;i<2;i++) {
          await page.keyboard.press('Tab')
          if (await button.evaluate(b=>b===document.activeElement)) break
        }
        assert.ok(await button.evaluate(b=>b===document.activeElement),'footer not keyboard-accessible')
        assert.ok((await hit(button)).ok,'footer no longer reachable after scroll')
      }
      if (compact) {
        await actions.last().click()
        await shell.waitFor({state:'detached'})
        assert.ok(await open.evaluate(b=>b===document.activeElement))
        assert.deepEqual(detailReads,[101]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
        console.log('PASS compact '+role.toLowerCase()+' report controls')
        return
      }
    }
    const snap=()=>root.evaluate(n=>n.outerHTML), original=await snap()
    const bar=root.locator('[data-gradient="overall"]')
    const initialBar=await bar.getAttribute('style')
    const btn=ext=>shell.getByRole('button',{name:new RegExp(ext,'i')})
    const get=async ext=>{
      const [d]=await Promise.all([page.waitForEvent('download',{timeout:20000}),btn(ext).click()])
      assert.equal(d.suggestedFilename(),label.replace(' ','_')+'.'+ext)
      return fs.readFile(await d.path())
    }
    const png=await inspectPng(page,await get('png'),lines===1)
    const mutated=(await snap())!==original
    assert.equal(mutated,before,'PNG modified the displayed report')
    assert.equal((await bar.getAttribute('style'))!==initialBar,before,'live score-bar style changed')
    const afterPng=await snap()
    await page.evaluate(msg=>{
      const p=CanvasRenderingContext2D.prototype,saved=p.fillText
      p.fillText=function(...a){p.fillText=saved;throw new Error(msg)}
    },probeError)
    const err=page.waitForEvent('console',{predicate:c=>c.type()==='error' && c.text().includes(probeError)})
    await btn('pdf').click(); await err
    const copies=await page.locator('body > div > [data-export-root]').count()
    assert.equal(copies,before?1:0,'failed PDF retained a report copy')
    assert.equal(await page.locator('iframe.html2canvas-container').count(),0)
    assert.equal(await snap(),afterPng,'failed PDF mutated the open report')
    const pdf=inspectPdf(await get('pdf'),lines===1)
    assert.equal(await snap(),afterPng,'PDF retry mutated the open report')
    // Legacy grading PDF rounded the DOM width down, enough to wrap a line.
    if (!(grading && before)) assert.ok(Math.abs((pdf[1]/pdf[0])/(png[1]/png[0])-1)<0.02,'PDF geometry differs from PNG')
    assert.equal(await page.locator('body > div > [data-export-root]').count(),copies)
    if (student || grading) {
      assert.ok(Math.abs(png[1]-2*await root.evaluate(n=>n.getBoundingClientRect().height))<=2,'PNG clipped to viewport')
      const [d]=await Promise.all([page.waitForEvent('download'),shell.getByRole('button',{name:'导出文本',exact:true}).press('Enter')])
      assert.equal(d.suggestedFilename(),label.replace(' ','_')+'.txt')
      const txt=await fs.readFile(await d.path(),'utf8')
      assert.match(txt,/总体评分: 3.25\/5/); assert.ok(txt.includes(report),'missing feedback in TXT')
    }
    if ((student || grading) && lines>1) await page.keyboard.press('Escape')
    else await shell.getByRole('button',{name:'关闭',exact:true}).click()
    await shell.waitFor({state:'detached'})
    assert.equal(await page.locator('[data-export-root]').count(),initialRoots+copies)
    if ((student || grading) && lines>1) {
      assert.ok(await open.evaluate(b=>b===document.activeElement),'close did not restore focus')
      assert.ok((await hit(open)).ok,'opener is covered after close')
      const home=page.locator('.dock-items button').first()
      assert.ok((await hit(home)).ok,'closed report still covers dock')
      await home.click();await page.waitForURL(u=>u.pathname!==route)
    }
    assert.deepEqual(detailReads,[101]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log('PASS actual '+role.toLowerCase()+' report export',JSON.stringify({lines,before,mutated,copies,png,pdf}))
  } finally {await page.close()}
}

;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox'],headless:true})
  try {
    if (process.argv.includes('--teacher-grading-only')) {
      await courseReport(browser,process.argv.includes('--before-teacher-grading'),'TEACHER',process.argv.includes('--long')?55:1,
        {compact:process.argv.includes('--compact-controls'),expectCovered:process.argv.includes('--expect-covered')})
      return
    }
    if (process.argv.includes('--admin-only')) {
      await courseReport(browser,process.argv.includes('--before-admin'),'ADMIN')
      return
    }
    if (process.argv.includes('--student-only')) {
      await courseReport(browser,process.argv.includes('--before-student'),'STUDENT',process.argv.includes('--long')?55:1,
        {compact:process.argv.includes('--compact-controls'),expectCovered:process.argv.includes('--expect-covered')})
      return
    }
    await scenario(browser,{dark:false})
    await scenario(browser,{dark:true,lines:55})
    // Extended matrix is intentionally opt-in to keep the existing hosted gate bounded.
    if (process.argv.includes('--extended')) {
      await scenario(browser,{dark:true,controlsOnly:true})
      await scenario(browser,{dark:false,lines:55,compact:true,controlsOnly:true})
    }
  } finally { await browser.close() }
})().catch(e=>{console.error(e);process.exitCode=1})
