// Usage: node student-dashboard-calendar-index.cjs DIST before|after
// Synthetic loopback only. Date instrumentation counts identical timestamp parses.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],origin='http://127.0.0.1:39786'
assert.ok(['before','after'].includes(mode))
const marker='2027-03-13T18:09:00.000Z',outside='2027-03-20T18:09:00.000Z'
const rows=[[201,'First',marker],[202,'Second','2027-03-13T19:10:00.000Z'],[203,'DST','2027-03-14T10:13:00.000Z'],[204,'End','2027-03-19T08:01:00.000Z'],[205,'Outside',outside],[206,'Bad','bad-date'],[207,'Expired','2027-03-13T01:05:00.000Z']].map(([id,title,dueDate])=>({id,title,dueDate}))
async function run(b,empty){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'America/Los_Angeles'}),reads=[],bad=[],errors=[]
 try{
  p.setDefaultTimeout(10000)
  await p.addInitScript(({marker,outside})=>{
   localStorage.setItem('token','fixture-only');localStorage.setItem('locale','zh-CN');window.EventSource=class{addEventListener(){}close(){}}
   const D=Date, start=D.now(), fake=D.parse('2027-03-13T12:00:00Z'),now=()=>fake+D.now()-start
   window.parses=[0,0]
   window.Date=new Proxy(D,{get(t,k){return k==='now'?now:Reflect.get(t,k)},construct(t,args,n){
    if(args[0]===marker)window.parses[0]++;if(args[0]===outside)window.parses[1]++
    return Reflect.construct(t,args.length?args:[now()],n)
   }})
  },{marker,outside})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'){bad.push(k);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()
   }
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:42,role:'STUDENT',username:'Fixture'})
   if(k==='/api/students/dashboard'){reads.push(k);return ok({recentCourses:[{id:3,title:'Ready'}],pendingAssignments:empty?[]:rows,stats:{}})}
   if(k.match(/^\/api\/assignments\/\d+\/submission$/)){reads.push(k);return ok(null)}
   return ok(k.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(k)?0:[])
  })
  await p.goto(origin+'/student/dashboard',{waitUntil:'networkidle'});await p.getByText('Ready',{exact:true}).waitFor()
  const cal=p.locator('div.max-w-lg').filter({has:p.locator('svg#filters')});const days=cal.locator('div.flex.flex-wrap.gap-3 > *')
  assert.equal(await days.count(),7)
  const wanted=[['First','Second'],['DST'],[],[],[],[],['End']]
  const times=[['Sat, 10:09','Sat, 11:10'],['Sun, 03:13'],[],[],[],[],['Fri, 01:01']]
  for(let i=0;i<7;i++){
   assert.equal(await days.nth(i).locator('span').nth(1).textContent(),String(13+i))
   if(i)await days.nth(i).click()
   assert.deepEqual(await cal.locator('.max-w-44 p:first-child').allTextContents(),empty?[]:wanted[i])
   assert.deepEqual(await cal.locator('.max-w-44 p:last-child').allTextContents(),empty?[]:times[i])
  }
  const counts=await p.evaluate(()=>window.parses)
  if(!empty){assert.ok(counts[1]>0);assert.equal(counts[0]-counts[1],mode==='before'?1:0)}else assert.deepEqual(counts,[0,0])
  assert.deepEqual(reads.slice().sort(),['/api/students/dashboard',...(empty?[]:rows.map(r=>'/api/assignments/'+r.id+'/submission'))].sort())
  assert.deepEqual(errors,[]);assert.deepEqual(bad,[])
  console.log('PASS',mode,empty?'empty':'mixed DST week',JSON.stringify(counts),'target GETs',reads.length)
 }finally{await p.close()}
}
;(async()=>{const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,args:bin?.args,executablePath:exe||await bin.executablePath()})
 try{await run(b,false);await run(b,true)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
