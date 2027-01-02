// Compiled teacher detail, local synthetic API only. Compare visible dates and constructor work, not latency.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode,report]=process.argv.slice(2), after=mode==='after',dist=path.resolve(bundle)
assert(['before','after'].includes(mode)&&report)
const origin='http://127.0.0.1:39223',link='/teacher/students/42?courseId=70'
const instants=['2026-03-08T06:59:00Z','2026-03-08T07:01:00Z','2026-11-01T05:30:00Z','2026-11-01T06:30:00Z','2026-07-01T16:00:00Z','2026-01-01','2026-03-08T02:31:00','invalid fixture','1700000000000',1700000000000,null]
const dates=Array.from({length:24},(_,i)=>instants[i%instants.length]),latest=instants[0],generated=instants[1]
async function run(browser,zone){
 const ctx=await browser.newContext({viewport:{width:1440,height:980},serviceWorkers:'block',reducedMotion:'reduce'})
 try{
 const p=await ctx.newPage(),cdp=await ctx.newCDPSession(p),reads=[],writes=[],foreign=[],errors=[]
 await cdp.send('Emulation.setTimezoneOverride',{timezoneId:zone})
 await p.addInitScript(()=>{
  localStorage.setItem('token','synthetic');localStorage.setItem('locale','en-US')
  window.EventSource=class{addEventListener(){} close(){}}
  const Native=Intl.DateTimeFormat
  window.datesWork={day:0,minute:0}
  Intl.DateTimeFormat=new Proxy(Native,{construct(C,args){
   const o=args[1]
   if(args[0]==='en-US'&&o?.month==='short'&&o.day==='2-digit'){
    if(Object.keys(o).length===2)window.datesWork.day++
    if(Object.keys(o).length===5&&o.hour==='2-digit'&&o.minute==='2-digit'&&o.hour12===false)window.datesWork.minute++
   }
   return Reflect.construct(C,args)
  }})
  window.dateOracle=(input,locale,kind,parse)=>{
   if(!input)return '-'
   const n=Number(input),d=parse==='detail'&&Number.isFinite(n)&&n>0?new Date(n):new Date(String(input))
   if(isNaN(d.getTime()))return '-'
   if(locale==='en-US'){
    const opts={month:'short',day:'2-digit'}
    if(kind==='minute')Object.assign(opts,{hour:'2-digit',minute:'2-digit',hour12:false})
    return new Native('en-US',opts).format(d).replace(',','')
   }
   const pad=x=>String(x).padStart(2,'0')
   return pad(d.getMonth()+1)+'月'+pad(d.getDate())+'日'+(kind==='minute'?' '+pad(d.getHours())+':'+pad(d.getMinutes()):'')
  }
 })
 p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(60000)
 await p.routeWebSocket('**/*',ws=>ws.close())
 await p.route('**/*',r=>{
  const q=r.request(),u=new URL(q.url()),k=u.pathname
  if(u.origin!==origin){foreign.push(u.origin);return r.abort()}
  if(q.method()!=='GET'){writes.push(k);return r.abort()}
  if(!k.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()
  }
  reads.push(k+u.search)
  const ok=data=>r.fulfill({json:{code:200,data}})
  const courses=[{id:'70',title:'Fixture course'}],profile={id:42,nickname:'Fixture learner',lastAccessTime:latest}
  if(k==='/api/users/profile')return ok({id:19,role:'TEACHER',username:'Fixture'})
  if(k==='/api/teachers/students/42')return ok(profile)
  if(k==='/api/teachers/students/42/courses')return ok(courses)
  if(k==='/api/teachers/students/42/activity')return ok({recentEvents:dates.map((occurredAt,i)=>({eventType:'lesson',title:'Fixture event '+i,courseTitle:'Fixture course',occurredAt}))})
  if(k==='/api/behavior/summary')return ok({signals:{goalSignals:{totalGoalCount:24,overdueCount:24,latestActionAt:latest,nextTargetDate:generated,overdueGoals:dates.map((targetDate,i)=>({goalId:i+1,title:'Fixture goal '+i,targetDate}))}}})
  if(k==='/api/behavior/insights')return ok({explainScore:{text:'Fixture insight'},meta:{status:'success',generatedAt:generated},extra:{reportContext:{range:'7d'}}})
  return ok(/unread.*count/i.test(k)?0:k.endsWith('/history')||k.endsWith('/page')?{items:[],total:0}:{})
 })
 await p.goto(origin+link,{waitUntil:'domcontentloaded',timeout:120000})
 await p.getByText('Fixture event 23',{exact:true}).waitFor({timeout:120000}).catch(async e=>{console.error('Mount diagnostic',zone,p.url(),reads,errors,(await p.locator('body').innerText()).slice(0,450));throw e})
 await p.getByText('Fixture goal 23',{exact:true}).waitFor()
 await p.getByText('Fixture insight',{exact:true}).first().waitFor()
 const snapshot=async(locale)=>{
  await p.waitForFunction(locale=>localStorage.getItem('locale')===locale,locale)
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const x=await p.evaluate(({dates,latest,generated,locale})=>{
   const elements=[...document.querySelectorAll('main span,main div')],text=e=>e?.textContent.trim()
   const get=(s)=>elements.find(e=>!e.children.length&&text(e)===s)
   const prefix=(s)=>elements.find(e=>!e.children.length&&text(e).startsWith(s))
   const english=locale==='en-US',value=(input,kind,parse)=>window.dateOracle(input,locale,kind,parse)
   const goals=dates.map((_,i)=>text(get('Fixture goal '+i)?.nextElementSibling))
   const events=dates.map((_,i)=>text(get('Fixture event '+i)?.closest('div.flex.items-center.justify-between')?.lastElementChild))
   const latestAction=text(prefix((english?'Latest action':'最近动作')+':'))?.split(': ').at(-1)
   const gen=text(prefix((english?'Generated at':'生成时间')+'：'))?.split('：').at(-1)
   return {actual:{goals,events,latestAction,gen},expected:{goals:dates.map(v=>value(v,'day','behavior')),events:dates.map(v=>value(v,'minute','detail')),latestAction:value(latest,'minute','behavior'),gen:value(generated,'minute','behavior')},work:{...window.datesWork},zone:Intl.DateTimeFormat().resolvedOptions().timeZone}
  },{dates,latest,generated,locale})
  assert.deepEqual(x.actual,x.expected,locale+' '+x.zone+' visible labels vs independent native oracle')
  return {labels:x.actual,work:x.work,zone:x.zone}
 }
 async function select(code){const button=p.locator('button[title="Language"],button[title="语言"]').filter({visible:true}).first();await button.click();await p.getByRole('button',{name:code==='en-US'?/^English/:/^中文（简体）/}).click()}
 const initial=await snapshot('en-US'), switchedTo=zone==='Asia/Hong_Kong'?'America/New_York':'Asia/Hong_Kong'
 await select('zh-CN');const zh=await snapshot('zh-CN');await cdp.send('Emulation.setTimezoneOverride',{timezoneId:switchedTo})
 await select('en-US');const moved=await snapshot('en-US')
 assert.equal(initial.zone,zone);assert.equal(zh.zone,zone);assert.equal(moved.zone,switchedTo)
 assert.notDeepEqual(initial.labels.events,moved.labels.events)
 assert.deepEqual(zh.work,initial.work,'Chinese re-render should not construct English formatters')
 const delta={day:moved.work.day-zh.work.day,minute:moved.work.minute-zh.work.minute}
 assert(delta.day>0&&delta.minute>0);if(after){assert(delta.day<=3&&delta.minute<=6,JSON.stringify(delta))}else{assert(delta.day>=15&&delta.minute>=18,JSON.stringify(delta))}
 assert.deepEqual(errors,[]);assert.deepEqual(foreign,[]);assert.deepEqual(writes,[])
 for(const k of ['/api/behavior/summary','/api/behavior/insights','/api/teachers/students/42/activity'])assert.equal(reads.filter(q=>q.split('?')[0]===k).length,1,k)
 const readSet=[...new Set(reads)].sort(),nonpoll=reads.filter(q=>q.split('?')[0]!=='/api/notifications/unread/count').sort()
 return {initial,zh,moved,delta,nonpoll,readSet}
 }finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{const prior=after?JSON.parse(fs.readFileSync(report)):null,out={}
 for(const zone of ['Asia/Hong_Kong','America/New_York']){
  const cur=await run(b,zone);out[zone]=cur
  if(after){const prev=prior[zone];for(const phase of ['initial','zh','moved'])assert.deepEqual(cur[phase].labels,prev[phase].labels);assert.deepEqual(cur.nonpoll,prev.nonpoll);assert.deepEqual(cur.readSet,prev.readSet);for(const kind of ['day','minute'])assert(cur.initial.work[kind]<prev.initial.work[kind]&&cur.delta[kind]<prev.delta[kind])}
  console.log(JSON.stringify({mode,zone,initial:cur.initial.work,moved:cur.delta,visiblePerPhase:50,reads:cur.nonpoll.length,readSet:cur.readSet}))
 }
 if(!prior)fs.writeFileSync(report,JSON.stringify(out))
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
