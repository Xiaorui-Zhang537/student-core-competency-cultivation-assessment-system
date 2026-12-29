// Measure the actual chart projection, not HTTP latency. Both bundles use the same synthetic grade pages.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist = path.resolve(process.argv[2]), mode = process.argv[3], origin = 'http://127.0.0.1:39577'
assert(['before','after'].includes(mode))
const core = fs.readdirSync(path.join(dist,'assets')).find(f=>/^echartsCore-.*\.js$/.test(f))
assert(core)

const dates = Array.from({length:800}, (_,i)=>new Date(Date.UTC(2079,0,i+1,7,8,9,123)).toISOString())
const big = Array.from({length:800}, (_,i)=>{
  const index = i*197%800
  return {assignmentId:index+1,gradedAt:dates[index],score:index%99}
})
for(let i=0;i<200;i++)big.push({assignment:{id:i+1},gradedAt:dates[i],percentage:String(100-i%100)})
const x = dates.map(s=>s.slice(0,10)), y = dates.map((_,i)=>i<200?100-i%100:i%99)
const small = [null,
  {assignmentId:1,gradedAt:'2031-01-01',score:88},
  {assignmentId:2,gradedAt:'2030-01-02',score:10},
  {assignmentId:1,isPublished:true,createdAt:'2032-01-01',score:0},
  {submissionId:2,status:'published',updated_at:'2030-01-02',percentage:'62'},
  {assignmentId:3,status:'submitted',score:99},{status:'published',score:94},
  {assignmentId:4,gradedAt:'invalid',percentage:'11'},{assignmentId:4,gradedAt:'2030-02-02',score:40},
]
const expected = {
  101:[x,y],102:[['','2030-01-02','invalid'],[0,62,11]],103:[[],[]],104:[[],[]]
}
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1400,height:900}})
  p.setDefaultTimeout(25000)
  const calls=[],unexpected=[],errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{
    localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture')
    window.EventSource=class{addEventListener(){}close(){}}
    window.__trendParses=0;window.__trendDone=[]
    window.Date = new Proxy(Date,{construct(target,args,newTarget){
      // Only the 1000-row grade page contains these tagged timestamp strings.
      if(typeof args[0]==='string' && args[0].endsWith('T07:08:09.123Z'))++window.__trendParses
      return Reflect.construct(target,args,newTarget)
    }})
    const send=XMLHttpRequest.prototype.send
    XMLHttpRequest.prototype.send=function(...args){
      this.addEventListener('loadend',()=>{ const id=this.getResponseHeader('X-Trend-Course');if(id)setTimeout(()=>window.__trendDone.push(id),0) },{once:true})
      return send.apply(this,args)
    }
  })
  await p.routeWebSocket('**/*', ws=>ws.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,ins=k==='/api/ability/student/dimension-insights'
   if(u.origin!==origin || req.method()!==(ins?'POST':'GET')){unexpected.push(req.method()+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   const q=u.searchParams,id=q.get('courseId')
   if(k==='/api/users/profile')return ok({id:12,role:'STUDENT',username:'Fixture'})
   if(k==='/api/students/my-courses/paged')return ok({items:[101,102,103,104].map(id=>({id,title:'Course '+id}))})
   if(k==='/api/students/analysis')return ok({kpi:{avgScore:86,completionRate:73,studyHours:17,activeDays:4}})
   if(k==='/api/grades/student/12/page'){
     assert.equal(q.get('page'),'1');assert(id in expected)
     const size=q.get('size');calls.push(size+':'+id)
     if(size==='500')return ok({items:[]})
     assert.equal(size,'1000')
     const headers={'X-Trend-Course':id}
     if(id==='104')return r.fulfill({status:503,headers,json:{code:503,message:'Synthetic trend failure'}})
     const items=id==='101'?big:id==='102'?small:[{assignmentId:1,status:'draft',score:92}]
     return r.fulfill({headers,json:{code:200,data:{items}}})
   }
   if(k==='/api/assignments')return ok({items:[]})
   if(k.endsWith('/report/latest-by-context'))return ok({courseId:Number(id),recommendations:'Report '+id})
   if(ins)return ok({items:[]})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
  for(const id of Object.keys(expected)){
    if(id!=='101'){
      await p.locator('button.ui-pill--select').first().click()
      await p.locator('.ui-popover-menu').getByRole('button',{name:'Course '+id,exact:true}).click()
    }
    await p.waitForFunction(id=>window.__trendDone.includes(id),id)
    await p.locator('.perf-section--large').last().scrollIntoViewIfNeeded()
    await p.getByText('Report '+id,{exact:true}).waitFor({state:'attached'})
    await p.waitForFunction(async ({core,n})=>{
      const api=Object.values(await import('/assets/'+core)).find(v=>typeof v?.getInstanceByDom==='function')
      const el=document.querySelector('.trend-area-chart')
      return el && api?.getInstanceByDom(el)?.getOption()?.series?.[0]?.data?.length===n
    },{core,n:expected[id][0].length})
    const points=await p.evaluate(async core=>{
      const api=Object.values(await import('/assets/'+core)).find(v=>typeof v?.getInstanceByDom==='function')
      const opt=api.getInstanceByDom(document.querySelector('.trend-area-chart')).getOption()
      return [opt.xAxis[0].data,opt.series[0].data]
    },core)
    assert.deepEqual(points,expected[id])
  }
  const parses=await p.evaluate(()=>window.__trendParses)
  if(mode==='before')assert(parses>10000,parses);else assert.equal(parses,big.length)
  assert.deepEqual(calls,Object.keys(expected).flatMap(id=>['500:'+id,'1000:'+id]))
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
  const chartSha=crypto.createHash('sha256').update(JSON.stringify(expected)).digest('hex')
  console.log(JSON.stringify({mode,rows:big.length,taggedDateConstructions:parses,chartLengths:Object.values(expected).map(a=>a[0].length),chartSha,calls}))
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
