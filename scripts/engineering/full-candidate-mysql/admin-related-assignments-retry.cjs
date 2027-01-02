// Compiled admin course route, read-only synthetic HTTP; no backend or credentials.
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert(['before','after'].includes(mode))
const origin = 'http://127.0.0.1:39833'
const page = items => ({items,page:1,total:items.length,totalPages:1})
const lessons = [17,18].map(id=>({id,chapterId:7,orderIndex:id,title:'Lesson '+id}))
const assignments = [{id:1,lessonId:17,title:'A17'},{id:2,lessonId:'18',title:'A18'}]
async function check(browser,scenario) {
  const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1100}})
  try {
    p.setDefaultTimeout(20000)
    await p.addInitScript(()=>{
      localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US')
      window.EventSource=class {addEventListener(){} close(){}}
    })
    const requests=[],writes=[],externals=[],errors=[]
    let reads=0,release
    p.on('pageerror',e=>errors.push(e.message))
    await p.routeWebSocket('**/*',ws=>ws.close())
    await p.route('**/*',async r=>{
      const req=r.request(),u=new URL(req.url()),k=u.pathname
      if(req.method()!=='GET'){writes.push(k);return r.abort()}
      if(u.origin!==origin){externals.push(k);return r.abort()}
      if(!k.startsWith('/api/')){
        const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return file.startsWith(dist+path.sep)?r.fulfill({path:file}):r.abort()
      }
      requests.push(k)
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
      if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Course'}})
      if(k==='/api/teachers/analytics/course/51')return ok({totalAssignments:27,totalStudents:8})
      if(k==='/api/chapters/course/51')return ok([{id:7,title:'Chapter'}])
      if(k==='/api/lessons/course/51')return ok(lessons)
      if(k==='/api/assignments'){
        const turn=++reads
        assert.deepEqual(Object.fromEntries(u.searchParams),{courseId:'51',page:'1',size:'200'})
        if(scenario.startsWith('recover') && reads<=2)
          return r.fulfill({status:503,json:{message:'Fixture unavailable'}})
        if(scenario.startsWith('recover') && reads===3)await new Promise(resolve=>{release=resolve})
        const rows=scenario==='recover-remount'?[{id:turn,lessonId:17,title:'Revision '+turn}]:assignments
        return ok(page(scenario.endsWith('empty')?[]:rows))
      }
      if(k.endsWith('lesson-notes')||k.includes('/ability-reports')||k.includes('/students'))return ok(page([]))
      return ok(k.includes('unread')?0:[])
    })
    await p.goto(origin+'/admin/courses/51?tab=content',{waitUntil:'networkidle'})
    const main=p.getByRole('main'), aside=main.locator('aside')
    const card=main.locator('section .panel-v2-warning').first(), badge=card.locator('h4 + span')
    const retry=card.getByRole('button',{name:'Retry'}), message=card.getByText('Related assignments could not be loaded.')
    const current=main.locator('section h4').first()
    const controls=()=>requests.filter(k=>k!=='/api/assignments')
    const empty=card.locator(':scope p').last()
    await aside.waitFor();assert.equal(await current.innerText(),'Lesson 17')
    const gradeTab=main.locator('button[aria-pressed]').filter({hasText:'Grades'})
    assert.match(await gradeTab.innerText(),/\b27\b/,'independent course-wide count')
    assert.equal(reads,1)
    if(scenario.startsWith('recover') && mode==='after'){
      await message.waitFor();assert.equal(await badge.count(),0);assert.equal(await empty.count(),0)
      const initialControls=controls()
      await retry.click();await message.waitFor();assert.equal(reads,2)
      assert.equal(await badge.count(),0);assert.deepEqual(controls(),initialControls)
      await retry.evaluate(b=>{b.click();b.click()})
      await card.getByRole('status').filter({hasText:'Loading'}).waitFor()
      assert.equal(await retry.count(),0);assert.equal(await badge.count(),0)
      assert.deepEqual(controls(),initialControls)
      if(scenario==='recover-remount'){
        const tab=name=>main.locator('button[aria-pressed]').filter({hasText:name})
        await tab('Students').press('Enter');await aside.waitFor({state:'detached'})
        await tab('Content').press('Enter');await card.getByText('Revision 4',{exact:true}).waitFor()
        assert(release);release();await p.waitForLoadState('networkidle')
        assert.deepEqual(await card.locator('li .font-medium').allTextContents(),['Revision 4'])
      }else{
        await aside.getByRole('button',{name:/Lesson 18$/}).press('Enter')
        await current.getByText('Lesson 18',{exact:true}).waitFor()
        assert.equal(await card.locator('li').count(),0)
        await p.waitForFunction(()=>document.querySelector('main section h4')?.textContent==='Lesson 18')
        assert.equal(reads,3);assert(release);release()
        await badge.waitFor()
        if(scenario.endsWith('empty')){
          assert.equal(await badge.innerText(),'0');assert(await empty.isVisible())
        }else {
          assert.equal(await badge.innerText(),'1');assert.deepEqual(await card.locator('li .font-medium').allTextContents(),['A18'])
          await aside.getByRole('button',{name:/Lesson 17$/}).press('Enter')
          await card.getByText('A17',{exact:true}).waitFor()
        }
        assert.equal(await message.count(),0);assert.equal(await retry.count(),0)
        assert.deepEqual(controls().filter(k=>initialControls.includes(k)&&!/lesson-notes|materials/.test(k)),
                         initialControls.filter(k=>!/lesson-notes|materials/.test(k)))
      }
    }else if(scenario.startsWith('recover') || scenario.endsWith('empty')){
      assert.equal(await badge.innerText(),'0');assert(await empty.isVisible())
      assert.equal(await retry.count(),0);assert.equal(await message.count(),0)
    }else {
      await card.getByText('A17',{exact:true}).waitFor();assert.equal(await badge.innerText(),'1')
      await aside.getByRole('button',{name:/Lesson 18$/}).press('Enter')
      await card.getByText('A18',{exact:true}).waitFor();assert.equal(await badge.innerText(),'1')
    }
    assert.equal(reads,scenario.startsWith('recover')&&mode==='after'?(scenario==='recover-remount'?4:3):1)
    assert.match(await gradeTab.innerText(),/\b27\b/,'scoped retry must not replace course-wide count')
    assert.deepEqual(writes,[]);assert.deepEqual(externals,[]);assert.deepEqual(errors,[])
    console.log(mode,scenario,JSON.stringify({assignmentReads:reads,nonGET:writes.length,pageErrors:errors.length,external:externals.length}))
  } finally {await p.close()}
}
;(async()=>{
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
  const cases=process.argv.includes('--smoke')?['recover-rows']:['recover-rows','recover-empty','recover-remount','initial-empty','initial-rows']
  try{for(const s of cases)await check(b,s)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
