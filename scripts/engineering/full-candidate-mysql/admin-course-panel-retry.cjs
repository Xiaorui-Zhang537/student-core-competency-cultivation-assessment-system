// Run: node admin-course-panel-retry.cjs DIST before|after
// Chromium renders the actual course page. All requests are intercepted locally.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert.ok(['before','after'].includes(mode))
const origin = 'http://127.0.0.1:39643'
const chapters='/api/chapters/course/51', lessons='/api/lessons/course/51', notes='/api/admin/courses/51/lesson-notes',
  roster='/api/teachers/analytics/course/51/students', grades='/api/teachers/analytics/class-performance/51', reports='/api/admin/ability-reports'
const cases=[['content',chapters,'Fixture lesson'],['content',notes,'Fixture note'],['students',roster,'F17'],['grades',grades,null],['reports',reports,'Fixture report']]
const paged=items=>({items,total:items.length,totalPages:1,page:1})
async function check(browser, [tab,target,marker]) {
  const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  const seen=[], writes=[], errors=[]
  let stage='initial'
  try {
    p.setDefaultTimeout(10000)
    await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
    p.on('pageerror',e=>errors.push(e.message))
    await p.routeWebSocket('**/*',ws=>ws.close())
    await p.route('**/*',async r=>{
      const req=r.request(),u=new URL(req.url()),k=u.pathname
      if(req.method()!=='GET'){writes.push(k);return r.abort()}
      if(u.origin!==origin)return r.abort()
      if(!k.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()
      }
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(k===target && !(k===reports && u.searchParams.get('size')==='1')){
        seen.push(k+u.search)
        if(stage!=='healthy')return r.fulfill({status:503,json:{message:'Synthetic '+stage+' failure'}})
      }
      if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
      if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
      if(k===lessons)return ok([{id:17,title:'Fixture lesson',courseId:51}])
      if(k===chapters)return ok([])
      if(k===roster)return ok(paged(tab==='students'?[{studentId:42,studentName:'F17'}]:[]))
      if(k===grades)return ok({gradeDistribution:[]})
      if(k==='/api/teachers/analytics/course/51')return ok({totalStudents:19,totalAssignments:2})
      if(k===notes)return ok(paged([{studentId:42,lessonId:17,notes:'Fixture note'}]))
      if(k===reports)return ok(paged([{id:4,title:'Fixture report',studentId:42,assignmentId:9,createdAt:'2022-01-01'}]))
      if(k==='/api/assignments')return ok(paged([]))
      return ok(/unread.*count/i.test(k)?0:[])
    })
    await p.goto(origin+'/admin/courses/51?tab='+tab,{waitUntil:'networkidle'})
    const main=p.getByRole('main'), alert=main.getByRole('alert')
    await alert.getByText('Synthetic initial failure',{exact:true}).waitFor()
    const retry=alert.getByRole('button',{name:'重试',exact:true}), initial=seen.length, key=seen.at(-1)
    assert.ok(initial>0)
    if(mode==='before')assert.equal(await retry.count(),0)
    else{
      stage='repeat'; await retry.click()
      await alert.getByText('Synthetic repeat failure',{exact:true}).waitFor()
      assert.equal(seen.length,initial+1);assert.equal(seen.at(-1),key)
      stage='healthy';await retry.click()
      if(marker)await main.getByText(marker,{exact:true}).first().waitFor()
      else await main.getByRole('heading',{name:'学生表现排行',exact:true}).waitFor()
      await alert.waitFor({state:'detached'})
      assert.equal(seen.length,initial+2);assert.equal(seen.at(-1),key)
    }
    assert.equal(new URL(p.url()).searchParams.get('tab'),tab)
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
    console.log('PASS',mode,target,JSON.stringify(seen))
  }finally{await p.close()}
}
;(async()=>{
  const exe=process.env.CHROMIUM_EXECUTABLE, bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
  const b=await chromium.launch({executablePath:exe||await bin.executablePath(),args:bin?.args,headless:true})
  try{for(const c of cases)await check(b,c)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
