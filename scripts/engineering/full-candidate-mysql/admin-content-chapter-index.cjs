// node admin-content-chapter-index.cjs DIST before|after
// Real admin course-content screen; every request is loopback-intercepted and read-only.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert(['before','after'].includes(mode))
const origin = 'http://127.0.0.1:39667', firstId = 8100200, n=40
const chapters = Array.from({length:n},(_,i)=>({
  id: i%3===0?String(firstId+i):firstId+i, title:i===18?'':'Chapter '+i,
  ...(i%3===0?{order:(i*7)%9}:{orderIndex:(i*7)%9}), fixtureKind:'outline'
}))
// String and numeric IDs collide intentionally; find historically chose the FIRST record.
chapters.push({id:String(firstId+23),title:'Duplicate should not win',orderIndex:-3,fixtureKind:'outline'})
const lessons = Array.from({length:n},(_,i)=>({id:i+301, title:'Lesson '+i,chapterId:i%2?String(firstId+i):firstId+i,orderIndex:70-i}))
lessons.push({id:601,title:'Second lesson 23',chapterId:firstId+23,orderIndex:100},
  {id:602,title:'First lesson 23',chapterId:firstId+23,orderIndex:0},
  {id:603,title:'Missing chapter lesson',chapterId:firstId+60,orderIndex:200},
  {id:604,title:'Unattached lesson',chapterId:null,orderIndex:202},
  {id:605,title:'Zero chapter lesson',chapterId:0,orderIndex:201})
function expected(){
  const order=[]
  for (let rank=0;rank<9;rank++){
    for(let i=0;i<n;i++)if((i*7)%9===rank)order.push(i)
    if(rank===0)order.push(60)
  }
  return [...order.map((i,idx)=>[i===60||i===18?'第'+(idx+1)+'章':'Chapter '+i,
    i===60?['Missing chapter lesson']:i===23?['First lesson 23','Lesson 23','Second lesson 23']:['Lesson '+i]]),
    ['Ungrouped',['Zero chapter lesson','Unattached lesson']]]
}
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}})
 try{
  p.setDefaultTimeout(10000)
  const gets=[],writes=[],errors=[]
  await p.addInitScript(()=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}
   // Count actual reads of IDs on fixture chapter records only, irrespective of the lookup implementation.
   const parse=JSON.parse;window.probes={reads:0,records:0}
   JSON.parse=function(...args){
     const obj=Reflect.apply(parse,JSON,args)
     if(Array.isArray(obj?.data)&&obj.data[0]?.fixtureKind==='outline') {
       for(const chapter of obj.data) {
         const id=chapter.id
         Object.defineProperty(chapter,'id',{enumerable:true,configurable:true,get(){window.probes.reads++;return id}})
         window.probes.records++
       }
     }
     return obj
   }
  })
  p.on('pageerror',e=>errors.push(e.message))
  await p.routeWebSocket('**/*',ws=>ws.close())
  const present=scenario==='large'?lessons:scenario==='empty'?[]:scenario==='sparse'?[lessons[0]]:lessons.slice(-2)
  await p.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url()),k=u.pathname
    if(req.method()!=='GET'){writes.push(k);return r.abort()}
    if(u.origin!==origin)return r.abort()
    if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html'); return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
    gets.push(k)
    const ok=data=>r.fulfill({json:{code:200,data}})
    if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
    if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
    if(k==='/api/chapters/course/51')return ok(chapters)
    if(k==='/api/lessons/course/51')return ok(present)
    if(k==='/api/assignments'||k==='/api/admin/courses/51/lesson-notes'||k==='/api/admin/ability-reports')return ok({items:[],total:0,totalPages:0,page:1})
    return ok(/unread.*count/i.test(k)?0:[])
  })
  await p.goto(origin+'/admin/courses/51?tab=content',{waitUntil:'networkidle'})
  const aside=p.locator('main aside'), groups=aside.locator('div.select-none')
  await aside.waitFor()
  const snap=()=>groups.evaluateAll(rows=>rows.map(r=>[r.querySelector('.truncate').textContent.trim(),[...r.nextElementSibling.querySelectorAll('button .truncate')].map(s=>s.textContent.trim())]))
  const exp=scenario==='large'?expected():scenario==='empty'?[]:scenario==='sparse'?[['Chapter 0',['Lesson 0']]]:[['Ungrouped',['Zero chapter lesson','Unattached lesson']]]
  assert.deepEqual(await snap(),exp)
  const w=await p.evaluate(()=>({...window.probes}))
  assert(w.records>=41,'instrumented chapter responses')
  if(scenario==='large'){
    // A rerender from collapse/select must leave both ordering and the chosen lesson intact.
    const header=groups.filter({hasText:'Chapter 23'}), button=aside.getByRole('button',{name:/Second lesson 23/})
    await header.click(); await button.waitFor({state:'hidden'});await header.click()
    await button.click();await p.locator('section h4').getByText('Second lesson 23',{exact:true}).waitFor()
    assert.deepEqual(await snap(),exp)
    assert.deepEqual(await p.evaluate(()=>({...window.probes})),w)
    if(mode==='before')assert(w.reads>1000)
    else assert(w.reads>0&&w.reads<=w.records)
  } else if (scenario==='sparse') assert.equal(w.reads,1,'do not scan unused chapters past the sole early match')
  else assert.equal(w.reads,0,'empty and ungrouped-only outlines need no chapter ID lookup')
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  const endpoints=Object.fromEntries([...new Set(gets)].sort().map(k=>[k,gets.filter(x=>x===k).length]))
  console.log(mode,scenario,JSON.stringify({chapterRecords:chapters.length,groups:exp.length,lessons:present.length,...w,gets:endpoints,writes:writes.length,errors:errors.length}))
 }finally{await p.close()}
}
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 try{for(const s of ['large','sparse','ungrouped','empty'])await run(browser,s)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
