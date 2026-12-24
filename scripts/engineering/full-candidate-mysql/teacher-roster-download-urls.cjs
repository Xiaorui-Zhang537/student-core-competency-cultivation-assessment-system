// Actual Chromium downloads on one roster visit. All data is synthetic; reject non-GET.
// Count this view's CSV object URLs, not heap bytes, files, or unrelated browser objects.
const assert = require('node:assert/strict')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [bundle, version] = process.argv.slice(2)
assert(['before', 'after'].includes(version))
const dist = path.resolve(bundle), base = 'http://127.0.0.1:39813'
const roster = '/api/teachers/analytics/course/51/students', exportPath = roster + '/export'
const names = ['Fixture "A", 一', 'Fixture B', 'Fixture C']
const dims = ['MORAL_COGNITION','LEARNING_ATTITUDE','LEARNING_ABILITY','LEARNING_METHOD','ACADEMIC_GRADE']
const scores = [92,79,64,44,81]
const rows = names.map((studentName,i) => ({studentId:101+i,studentName,studentNo:'F'+(101+i),progress:25,
  completedLessons:2,totalLessons:8,averageGrade:80,activityLevel:'medium',studyTimePerWeek:3,radarArea:80-i,
  radarClassification:'B',dimensionScores:Object.fromEntries(dims.map((k,j)=>[k,scores[j]]))}))
const header = 'student_id,name,progress,completed_lessons,total_lessons,average_grade,activity_level,study_time_per_week,last_active_at,joined_at,radar_area,radar_classification,'+
  dims.flatMap(d=>[d+'_score',d+'_rating']).join(',')
const lines = ['"F101","Fixture ""A"", 一",25,2,8,80,"medium",3,"","",80,"B",92,A,79,B,64,C,44,D,81,B',
               '"F103","Fixture C",25,2,8,80,"medium",3,"","",78,"B",92,A,79,B,64,C,44,D,81,B']
const full = Buffer.from('\uFEFFidentifier,remark\r\nF101,"本文, CSV"\r\nF103,"Mixed ""quotes"""\r\n')
async function main() {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try {
    const page = await browser.newPage({serviceWorkers:'block',acceptDownloads:true,reducedMotion:'reduce',viewport:{width:1440,height:960}})
    page.setDefaultTimeout(12000)
    await page.addInitScript(() => {
      localStorage.setItem('token','synthetic-teacher');localStorage.setItem('locale','en-US')
      window.EventSource=class {addEventListener(){}close(){}}
      const entries = new Map(), create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
      const click = HTMLAnchorElement.prototype.click
      URL.createObjectURL = blob => {
        const url=create(blob)
        if(blob instanceof Blob && blob.type.startsWith('text/csv')) entries.set(url,{type:blob.type,clicks:0,revokes:0,afterClick:false})
        return url
      }
      HTMLAnchorElement.prototype.click = function() {
        const e=entries.get(this.href)
        if(e) {e.clicks++;e.filename=this.download;e.liveAtClick=e.revokes===0;queueMicrotask(()=>{e.afterClick=true})}
        return click.call(this)
      }
      URL.revokeObjectURL = url => {
        const e=entries.get(url)
        if(e){e.revokes++;e.deferred=e.afterClick}
        return revoke(url)
      }
      window.rosterCsvEntries=()=>Array.from(entries.values())
    })
    const exportReads=[],rosterReads=[],writes=[],errors=[],files=[],retained=[]
    let rejectNext=false,downloadEvents=0
    page.on('pageerror',e=>errors.push(e.message));page.on('download',()=>downloadEvents++)
    await page.routeWebSocket('**/*',w=>w.close())
    await page.route('**/*',async route=>{
      const req=route.request(), u=new URL(req.url())
      if(req.method()!=='GET'){writes.push(req.method()+' '+u.pathname);return route.abort()}
      if(u.origin!==base)return route.abort()
      if(!u.pathname.startsWith('/api/')){
        const file=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html')
        return file.startsWith(dist+path.sep)?route.fulfill({path:file}).catch(()=>route.abort()):route.abort()
      }
      if(u.pathname===exportPath){
        exportReads.push(Object.fromEntries(u.searchParams))
        if(rejectNext){rejectNext=false;return route.fulfill({status:503,body:'test unavailable'})}
        return route.fulfill({contentType:'text/csv',body:full})
      }
      let value=[]
      if(u.pathname===roster){rosterReads.push(Object.fromEntries(u.searchParams));value={items:rows,total:rows.length}}
      else if(u.pathname==='/api/users/profile')value={id:31,username:'Fixture',role:'TEACHER'}
      else if(u.pathname==='/api/courses/51')value={id:51,title:'Fixture course'}
      else if(u.pathname.includes('unread/count'))value=0
      return route.fulfill({json:{code:200,data:value}})
    })
    await page.goto(base+'/teacher/courses/51/students',{waitUntil:'domcontentloaded'})
    const row = id=>page.locator('tbody tr').filter({has:page.locator('input[value="'+id+'"]')})
    await row(101).waitFor()
    await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===roster && new URL(r.url()).searchParams.get('search')==='fixture'),page.locator('.filters-row input').fill('fixture')])
    await row(101).locator('input').check();await row(103).locator('input').check()
    const single=page.locator('.popover-glass').getByRole('button',{name:'Export',exact:true})
    const selected=page.locator('.filters-row').getByRole('button',{name:'Export',exact:true})
    const all=page.getByRole('button',{name:'Export Data',exact:true})
    async function download(button,filename,expected) {
      const [d]=await Promise.all([page.waitForEvent('download'),button.click()])
      assert.equal(d.suggestedFilename(),filename);assert.equal(await d.failure(),null)
      const parts=[];for await(const b of await d.createReadStream())parts.push(b)
      const body=Buffer.concat(parts);assert.deepEqual(body,expected,filename)
      if(version==='after')await page.waitForFunction(n=>window.rosterCsvEntries().filter(e=>e.revokes===1).length===n,files.length+1)
      const entries=await page.evaluate(()=>window.rosterCsvEntries())
      assert.equal(entries.length,files.length+1)
      for(const e of entries) {assert.equal(e.clicks,1);assert.equal(e.liveAtClick,true);assert.equal(e.type,'text/csv;charset=utf-8')
        assert.equal(e.revokes,version==='after'?1:0);if(version==='after')assert.equal(e.deferred,true)}
      assert.equal(entries.at(-1).filename,filename)
      retained.push(entries.filter(e=>e.revokes===0).length)
      files.push({filename,sha256:createHash('sha256').update(body).digest('hex')})
    }
    for(let round=0;round<2;round++){
      if(!await single.isVisible())await row(101).locator('td').last().getByRole('button').click()
      await download(single,'course_51_student_101.csv',Buffer.from([header,lines[0],''].join('\n')))
      await download(selected,'course_51_students_selected.csv',Buffer.from([header,...lines,''].join('\n')))
      await download(all,'course_51_students.csv',full)
    }
    rejectNext=true
    await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===exportPath && r.status()===503),all.click()])
    await page.getByText('Export failed',{exact:true}).first().waitFor()
    assert.equal(downloadEvents,6);assert.equal(await page.evaluate(()=>window.rosterCsvEntries().length),6)
    await download(all,'course_51_students.csv',full)
    assert.equal(downloadEvents,7)
    assert.deepEqual(retained,version==='before'?[1,2,3,4,5,6,7]:Array(7).fill(0))
    assert.deepEqual(rosterReads,[{page:'1',size:'20',sortBy:'radar'},{page:'1',size:'20',search:'fixture',sortBy:'radar'}])
    assert.deepEqual(exportReads,Array(4).fill({search:'fixture',sortBy:'radar'}))
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log('PASS '+version,JSON.stringify({files,retained,exportReads,rosterReads,downloadEvents,failedExportNoDownload:true,writes,errors}))
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
