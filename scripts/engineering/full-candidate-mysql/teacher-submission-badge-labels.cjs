// Read-only synthetic teacher submission-list fixture. Usage: node SCRIPT DIST before|after
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const origin='http://127.0.0.1:39827',dist=path.resolve(process.argv[2]),before=process.argv[3]==='before'
assert(['before','after'].includes(process.argv[3]))
const students=Array.from({length:9},(_,i)=>({id:i+1,username:'Fixture '+(i+1)}))
const input=['SUBMITTED','submitted','submitted','DRAFT','LATE',null,'Mystery',' LATE ','','GRADED']
const submissions=input.flatMap((status,i)=>status===null?[]:[{id:100+i,studentId:i+1,studentName:'Fixture '+(i+1),status}])
const grades=[{studentId:2,status:'PUBLISHED'},{studentId:3,status:'RETURNED',resubmitUntil:'2099-01-01'}]
const zh=['已提交','已评分','已退回','草稿','迟交','未提交','mystery','late','已提交','已评分']
const en=['Submitted','Graded','Returned','Draft','Late','Unsubmitted','mystery','late','Submitted','Graded']
async function main(){
 const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const browser=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
 try{
  const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}})
  const reads=[],writes=[],errors=[],external=[]
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.EventSource=class{addEventListener(){}close(){}}})
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),p=u.pathname
   if(u.origin!==origin){external.push(u.origin);return route.abort()}
   if(req.method()!=='GET'){writes.push(p);return route.abort()}
   if(!p.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
    return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
   }
   const ok=data=>route.fulfill({json:{code:200,data}})
   if(p==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'FixtureTeacher'})
   if(p==='/api/assignments/731'){reads.push(p+u.search);return ok({id:731,courseId:22,courseName:'Fixture course'})}
   if(p==='/api/assignments/731/submissions'){reads.push(p+u.search);return ok({items:submissions})}
   if(p==='/api/assignments/731/submission-stats'){reads.push(p+u.search);return ok({totalEnrolled:10,submittedCount:9,unsubmittedCount:1})}
   if(p==='/api/courses/22/students'){reads.push(p+u.search);return ok({items:students})}
   if(p==='/api/grades/assignment/731/page'){reads.push(p+u.search);return ok({items:grades})}
   return ok(/unread.*count/i.test(p)?0:[])
  })
  // Start on a separate read-only route; install a pass-through counter before setup captures t.
  await page.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>!!document.querySelector('#app')?.__vue_app__?.config.globalProperties.$router)
  await page.evaluate(async()=>{
   const app=document.querySelector('#app').__vue_app__,globals=app.config.globalProperties
   const c=Object.getOwnPropertySymbols(app._context.provides).map(k=>app._context.provides[k]).find(x=>typeof x?.global?.mergeLocaleMessage==='function').global
   window.fixtureComposer=c;window.fixtureCounts=[]
   const orig=c.t
   c.t=function(key,...a){if(typeof key==='string'&&(key.startsWith('teacher.submissions.status.')||key==='teacher.submissions.actions.grade'))window.fixtureCounts.push(key);return orig.call(this,key,...a)}
   await globals.$router.push('/teacher/assignments/731/submissions')
  })
  const root=page.locator('main.flex-1'),badges=root.locator('span.inline-flex.items-center.text-xs.rounded-full')
  async function verify(labels,merged=false){
   await page.waitForFunction(expected=>[...document.querySelectorAll('main.flex-1 span.inline-flex.items-center.text-xs.rounded-full')].map(e=>e.textContent.trim()).join('|')===expected.join('|'),labels)
   assert.deepEqual(await badges.allTextContents().then(x=>x.map(s=>s.trim())),labels)
   const names=await badges.evaluateAll(es=>es.map(el=>el.closest('.min-w-0').querySelector('.font-medium').textContent.trim()))
   assert.deepEqual(names,Array.from({length:10},(_,i)=>'Fixture '+(i+1)))
   const calls=await page.evaluate(()=>window.fixtureCounts.splice(0))
   const n=calls.filter(k=>k==='teacher.submissions.actions.grade').length
   const count=calls.length-n
   // A same-locale edit to the graded label invalidates only the two graded cards in the candidate.
   if(merged && !before){
    assert.equal(n,2)
    assert.deepEqual(calls.filter(k=>k!=='teacher.submissions.actions.grade'),Array(2).fill('teacher.submissions.status.graded'))
   } else {
    assert(n>0 && n%10===0)
    // One extra occurrence is the unsubmitted row's secondary (non-badge) text per full ten-card render.
    assert.equal(count,(before?61:9)*n/10)
   }
   return {cardRenders:n,statusTranslations:count}
  }
  const counts=[await verify(zh)]
  await page.getByRole('button',{name:'中文',exact:true}).click()
  await page.getByRole('button',{name:'English',exact:true}).click()
  counts.push(await verify(en))
  await page.evaluate(()=>window.fixtureComposer.mergeLocaleMessage('en-US',{teacher:{submissions:{status:{graded:'Marked (fixture)'}}}}))
  counts.push(await verify(en.map(x=>x==='Graded'?'Marked (fixture)':x),true))
  await page.getByRole('button',{name:'EN',exact:true}).click()
  await page.getByRole('button',{name:'中文（简体）',exact:true}).click()
  counts.push(await verify(zh))
  assert.deepEqual(reads.sort(),['/api/assignments/731','/api/assignments/731/submission-stats','/api/assignments/731/submissions?page=1&size=1000','/api/courses/22/students?page=1&size=1000','/api/grades/assignment/731/page?page=1&size=1000'].sort())
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  console.log('PASS 10 mixed rows: initial Chinese, English, same-locale message update, Chinese; status-key calls',counts,'; reads',reads)
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
