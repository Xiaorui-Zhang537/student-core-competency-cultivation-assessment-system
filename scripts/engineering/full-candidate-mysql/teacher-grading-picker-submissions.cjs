// Real Vue route, synthetic read-only responses; never start grading, call a model, or upload.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after'
assert.ok(after || mode === 'before', 'usage: node script.cjs dist before|after [--smoke]')
const origin = 'http://127.0.0.1:39749'
const delay = ms => new Promise(r => setTimeout(r, ms))
const until = async (f, why) => {
  for (let i=0; i<160; i++) { if (await f()) return; await delay(25) }
  throw Error('timeout: ' + why)
}
const assignmentLabel = id => 'Fixture assignment ' + id
const studentLabel = id => 'Fixture student ' + id
const rows = (aid, round) => Array.from({length:200}, (_,i) => ({
  id: Number(aid)*100000+round*1000+i+1, studentId: Number(aid)*1000+i+1,
  studentName: studentLabel(Number(aid)*1000+i+1), content: 'Fixture text ' + aid + '/' + (i+1),
  submittedAt: '2026-06-01T12:15:00', assignmentId: Number(aid)
}))
const pack = items => ({items,total:items.length,page:1,size:200,totalPages:items.length ? 1 : 0})
async function main() {
  const exe = process.env.CHROMIUM_EXECUTABLE
  const bin = !exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch(exe ? {executablePath:exe,headless:true} : {executablePath:await bin.executablePath(),args:bin.args,headless:true})
  const cases = process.argv.includes('--smoke') ? ['deep-files','deep-already-selected','race-aba','files-error','manual-retry'] :
    ['deep-text','deep-files','deep-assignment','deep-empty','deep-error','deep-closed','deep-course','deep-already-selected','manual-reload','manual-retry','race-success','race-error','race-aba','files-success','files-error','files-aba']
  try { for (const c of cases) {
    const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
    const calls = [], errors = [], writes = [], related = [], foreign = []
    let resumeA, pausedA, releaseA, releaseOptions, optionReads=0
    const optionsGate=new Promise(r=>{releaseOptions=r})
    const gate = new Promise(r => {resumeA=r})
    try {
      await page.addInitScript(()=>{localStorage.setItem('token','fixture-only');localStorage.setItem('locale','zh-CN');window.EventSource=class {addEventListener(){}close(){}}})
      page.on('pageerror',e=>errors.push(e.message))
      await page.routeWebSocket('**/*',ws=>ws.close())
      await page.route('**/*', async route => {
        const req = route.request(), u = new URL(req.url()), p = u.pathname
        if (req.method() !== 'GET') { writes.push(req.method()+' '+p); return route.abort() }
        if (u.origin !== origin) { foreign.push(u.origin); return route.abort() }
        if (!p.startsWith('/api/')) {
          const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
          return f.startsWith(dist+path.sep) ? route.fulfill({path:f}).catch(()=>route.abort()) : route.abort()
        }
        let data=[]
        if (p==='/api/users/profile') data={id:'12',username:'Fixture Teacher',role:'TEACHER'}
        else if (p==='/api/courses') data=pack(c==='deep-course'?[{id:3,title:'Fixture course'}]:[])
        else if (p==='/api/courses/3') data={id:3,title:'Fixture course'}
        else if (p==='/api/assignments') {
          if (++optionReads===1 && c==='deep-already-selected') await optionsGate
          data=pack([1,2].map(id=>({id,title:assignmentLabel(id)})))
        }
        else if (/^\/api\/assignments\/[12]\/submissions$/.test(p)) {
          const aid=p.split('/')[3], n=calls.filter(v=>v===aid).length+1; calls.push(aid)
          assert.equal(u.searchParams.get('page'),'1'); assert.equal(u.searchParams.get('size'),'200')
          if((c.startsWith('race') || c==='deep-already-selected') && aid==='1' && n===1){pausedA=true;await gate;releaseA=true}
          if(c==='deep-error'||(c==='race-error'&&aid==='1'&&n===1)||(c==='manual-retry'&&n===2)) return route.fulfill({status:500,json:{code:500,message:'fixture failure'}})
          // A repeated automatic read returns the same stable snapshot. ABA deliberately changes row identity.
          data=pack(c==='deep-empty'?[]:rows(aid,c==='race-aba'?n:1))
        } else if (p==='/api/files/related') {
          assert.equal(u.searchParams.get('purpose'),'submission')
          const rid=u.searchParams.get('relatedId'); related.push(rid);const index=related.length
          if(c.startsWith('files-')){
            if(related.length===1){pausedA=true;await gate;releaseA=true}
            if(c==='files-error'&&rid==='101001') return route.fulfill({status:500,json:{code:500,message:'fixture failure'}})
            // Use the captured request index, not resolve order, for the ABA case.
            data=[{id:Number(rid),originalName:'file-'+rid+'-'+index+'.txt'}]
          } else data=c==='deep-files'?[{id:701,originalName:'fixture-handout.txt'}]:[]
        } else if (/unread.*count/i.test(p)) data=0
        else if (/\/api\/(ai|grading)(\/|$)/.test(p)) throw Error('unexpected AI/grade read: '+p)
        return route.fulfill({json:{code:200,data}})
      })
      const deep=c.startsWith('deep')
      const qs=new URLSearchParams()
      if(deep){qs.set('assignmentId','1');if(c!=='deep-assignment')qs.set('studentId','1001');if(c!=='deep-closed')qs.set('openPicker','1')}
      else qs.set('openPicker','true')
      if(c==='deep-course')qs.set('courseId','3')
      await page.goto(origin+'/teacher/ai-grading?'+qs,{waitUntil:'domcontentloaded'})
      const controls=page.locator('.picker-controls')
      const ab=controls.locator('button').nth(0), sb=controls.locator('button').nth(1)
      const choose=async (button,label)=>{await button.click();await page.locator('.ui-popover-menu').getByRole('button',{name:label,exact:true}).click()}
      const optionList=async ()=>{await sb.click();const menu=page.locator('.ui-popover-menu');await menu.waitFor();return (await menu.locator('button').allTextContents()).map(x=>x.trim())}
      const hasAttach=()=>page.getByText('fixture-handout.txt',{exact:true})
      const text=aid=>page.getByText('Fixture text '+aid+'/1',{exact:true})
      const reload=()=>page.getByRole('button',{name:'重新加载',exact:true})
      if(c==='deep-already-selected'){
        // A user can open the picker and select the URL's assignment while the initial options request waits.
        await until(()=>optionReads===1,'mounted options held')
        await page.getByRole('button',{name:'从提交列表选择',exact:true}).click()
        await choose(ab,assignmentLabel(1));await until(()=>pausedA,'manual list read held')
        const optsDone=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments')
        releaseOptions();await (await optsDone).finished()
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
        resumeA()
        await text(1).waitFor();await until(()=>related.length===1,'URL student preselected')
      }
      if(c==='deep-closed'){
        await until(()=>related.length===1,'closed preselection reads file list')
        assert.equal(await controls.count(),0)
        await page.getByRole('button',{name:'从提交列表选择',exact:true}).click()
      }
      await controls.waitFor()
      if(deep){
        assert.equal((await ab.innerText()).trim(),assignmentLabel(1))
        assert.deepEqual(calls,after?['1']:['1','1'])
        if(c==='deep-empty'||c==='deep-error'){
          assert.deepEqual(await optionList(),[])
          assert.equal(await page.getByRole('button',{name:'添加已选',exact:true}).isEnabled(),false)
          assert.deepEqual(related,[])
        } else if(c==='deep-assignment'){
          assert.equal((await optionList()).length,200); assert.deepEqual(related,[])
        } else {
          await text(1).waitFor(); await until(()=>related.length===1,'selected attachment read')
          assert.equal((await sb.innerText()).trim(),studentLabel(1001))
          assert.deepEqual(related,['101001'])
          if(c==='deep-files') {await hasAttach().waitFor();assert.equal(await page.locator('input[type="checkbox"][value="701"]').isChecked(),true)}
          else await until(()=>page.getByRole('button',{name:'添加已选',exact:true}).isEnabled(),'text default usable')
        }
      } else if(c==='manual-retry'){
        // The existing reload action lives in the selected-student preview.
        await choose(ab,assignmentLabel(1));await choose(sb,studentLabel(1001))
        await text(1).waitFor();await until(()=>related.length===1,'initial selected student')
        const failed=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments/1/submissions'&&r.status()===500)
        await reload().click();await (await failed).finished()
        const success=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments/1/submissions'&&r.status()===200)
        await reload().click();await (await success).finished()
        await choose(sb,studentLabel(1002));await until(()=>related.length===2,'recovered list/second student')
        assert.deepEqual(calls,['1','1','1']);assert.deepEqual(related,['101001','101002'])
      } else if(c==='manual-reload'){
        assert.deepEqual(calls,[])
        await choose(ab,assignmentLabel(1))
        await until(()=>calls.length===1,'selected list')
        await choose(sb,studentLabel(1001)); await text(1).waitFor()
        await choose(ab,assignmentLabel(1));await text(1).waitFor();assert.deepEqual(calls,['1'])
        await reload().click();await until(()=>calls.length===2,'manual reload')
        assert.deepEqual(calls,['1','1'])
        await text(1).waitFor()
        assert.deepEqual(related,['101001'])
      } else if(c.startsWith('files-')){
        await choose(ab,assignmentLabel(1));await until(()=>calls.length===1,'A rows')
        await choose(sb,studentLabel(1001));await until(()=>pausedA,'held A file request')
        await choose(ab,assignmentLabel(2));await until(()=>calls.length===2,'B rows')
        await choose(sb,studentLabel(2001));await text(2).waitFor()
        await page.getByText('file-201001-2.txt',{exact:true}).waitFor()
        if(c==='files-aba'){
          await choose(ab,assignmentLabel(1));await until(()=>calls.length===3,'new A rows')
          await choose(sb,studentLabel(1001));await text(1).waitFor()
          await page.getByText('file-101001-3.txt',{exact:true}).waitFor()
        }
        const current=c==='files-aba'?'101001-3':'201001-2'
        const oldDone=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/files/related')
        resumeA();await (await oldDone).finished();await until(()=>releaseA,'old attachment completed')
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
        const names=await page.locator('.picker-controls ~ div li span[title]').allTextContents()
        const expected=after?['file-'+current+'.txt']:c==='files-error'?[]:['file-101001-1.txt']
        assert.deepEqual(names,expected)
        if(expected.length)assert.equal(await page.locator('input[type="checkbox"][value="'+expected[0].split('-')[1]+'"]').isChecked(),true)
        await text(c==='files-aba'?1:2).waitFor()
      } else {
        await choose(ab,assignmentLabel(1)); await until(()=>pausedA,'held first A')
        await choose(ab,assignmentLabel(2)); await until(()=>calls.length===2,'B list')
        await choose(sb,studentLabel(2001));await text(2).waitFor()
        await until(()=>related.length===1,'B attachment read')
        if(c==='race-aba') {
          await choose(ab,assignmentLabel(1));await until(()=>calls.length===3,'new A list')
          await choose(sb,studentLabel(1001));await text(1).waitFor()
          await until(()=>related.length===2,'new A attachment read')
          assert.equal(related.at(-1),'102001')
        }
        const oldDone=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments/1/submissions')
        resumeA();await (await oldDone).finished(); await until(()=>releaseA,'old A completed')
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
        if(c==='race-aba') {
          // Same student labels across the two A GETs; choosing A's second student exposes which row IDs survived.
          await choose(sb,studentLabel(1002));await until(()=>related.length===3,'second A student')
          assert.equal(related.at(-1),after?'102002':'101002')
          assert.deepEqual(calls,['1','2','1'])
        } else {
          const opts=await optionList()
          const expected=after?rows('2',1):c==='race-error'?[]:rows('1',1)
          assert.deepEqual(opts,expected.map(x=>x.studentName));assert.deepEqual(calls,['1','2'])
        }
      }
      assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(foreign,[])
      console.log('PASS',c,mode,JSON.stringify({submissionLists:calls,related,writes:0,pageErrors:0}))
    } finally {releaseOptions();resumeA();await page.close()}
  } } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
