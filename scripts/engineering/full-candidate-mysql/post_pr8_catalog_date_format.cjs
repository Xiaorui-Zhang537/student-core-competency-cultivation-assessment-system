// Baseline and candidate real student catalogue: ordinary non-mutating browse/open/close, no services.
const A=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3]||'before',origin='http://127.0.0.1:39750'
A(['before','after'].includes(mode))
const frame=p=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
async function run(b,n,lang,edges=false){
 const en=lang==='en-US',ctx=await b.newContext({serviceWorkers:'block',locale:lang,reducedMotion:'reduce',viewport:{width:1440,height:960}}),p=await ctx.newPage(),log=[],errors=[]
 const rows=Array.from({length:n},(_,i)=>({id:100+i,title:'Catalog '+i,teacherName:'Fixture',startDate:edges&&i===0?'not-a-date':'2027-03-14T06:30:00.000Z',endDate:edges&&i===0?null:'2027-11-07T04:30:00.000Z'}))
 try{
  const client=await ctx.newCDPSession(p);await client.send('Emulation.setTimezoneOverride',{timezoneId:'Asia/Hong_Kong'})
  await p.addInitScript(({lang})=>{
   localStorage.setItem('token','fixture');localStorage.setItem('locale',lang);window.EventSource=class{addEventListener(){}close(){}}
   window.calls={direct:0,constructed:0,format:0,batches:0,selfMs:0};const tracked=new WeakSet()
   let inBatch=false
   const markBatch=()=>{if(!inBatch){inBatch=true;window.calls.batches++;queueMicrotask(()=>{inBatch=false})}}
   const timed=fn=>{const t=performance.now();try{return fn()}finally{window.calls.selfMs+=performance.now()-t}}
   const exact=(l,o)=>l==='en-US'&&o?.year==='numeric'&&o?.month==='long'&&o?.day==='numeric'&&Object.keys(o).length===3
   const d=Date.prototype.toLocaleDateString
   Date.prototype.toLocaleDateString=function(l,o){if(!exact(l,o))return d.apply(this,arguments);markBatch();window.calls.direct++;return timed(()=>d.apply(this,arguments))}
   const orig=Intl.DateTimeFormat;const desc=Object.getOwnPropertyDescriptor(orig.prototype,'format')
   Object.defineProperty(orig.prototype,'format',{...desc,get(){const bound=desc.get.call(this);if(!tracked.has(this))return bound;return (...args)=>{markBatch();window.calls.format++;return timed(()=>bound(...args))}}})
   Intl.DateTimeFormat=new Proxy(orig,{construct(t,args,n){if(!exact(args[0],args[1]))return Reflect.construct(t,args,n);window.calls.constructed++;const fmt=timed(()=>Reflect.construct(t,args,n));tracked.add(fmt);return fmt}})
  },{lang})
  await p.routeWebSocket('**/*',w=>w.close());p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',async r=>{const q=r.request(),u=new URL(q.url()),k=u.pathname
   if(q.method()!=='GET'||u.origin!==origin){errors.push(q.method()+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');A(f.startsWith(dist+path.sep));return fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}}),page=(items,size)=>({items,page:1,size,total:items.length,totalPages:1})
   if(k==='/api/users/profile')return ok({id:'42',role:'STUDENT',username:'Fixture'})
   if(k==='/api/students/my-courses/paged'&&u.searchParams.get('size')==='12'){log.push('own');return ok(page([{id:82,title:'My course',progress:40,teacherName:'Fixture'}],12))}
   if(k==='/api/courses'){log.push('catalog');A.deepEqual([...u.searchParams].sort(),[['page','1'],['size','20']]);return ok(page(rows,20))}
   if(k==='/api/students/dashboard')return ok({stats:{},recentCourses:[],pendingAssignments:[]});return ok(/unread.*count/i.test(k)?0:k.endsWith('/paged')?page([],12):[])
  })
  await p.goto(origin+'/student/courses',{waitUntil:'domcontentloaded'});await p.getByRole('heading',{name:'My course',exact:true}).waitFor()
  const browse=p.getByRole('button',{name:en?'Browse Courses':'浏览课程',exact:true}),modal=p.locator('.modal-shell').filter({has:p.getByRole('heading',{name:en?'Course Store':'课程商店',exact:true})})
  const expected=(v,tz,english=en)=>{const d=new Date(v);if(isNaN(+d))return String(v);const parts=new Intl.DateTimeFormat('en-US',{timeZone:tz,year:'numeric',month:'long',day:'numeric'});if(english)return parts.format(d)
   const pp=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,year:'numeric',month:'numeric',day:'numeric'}).formatToParts(d).map(o=>[o.type,o.value]));return pp.year+'年'+pp.month+'月'+pp.day+'日'}
  for(const [i,tz] of ['Asia/Hong_Kong','America/Los_Angeles'].entries()){
   if(i){await modal.getByRole('button',{name:en?'Close':'关闭',exact:true}).click();await frame(p);await client.send('Emulation.setTimezoneOverride',{timezoneId:tz});}
   await p.evaluate(()=>{window.calls={direct:0,constructed:0,format:0,batches:0,selfMs:0}});await browse.click();await modal.locator('.course-store-card').last().waitFor();await frame(p)
   const rendered=await modal.locator('.course-store-card').allInnerTexts();A.equal(rendered.length,n)
   rows.forEach((r,j)=>{for(const d of [r.startDate,r.endDate].filter(Boolean))A(rendered[j].includes(expected(d,tz)),JSON.stringify([rendered[j],expected(d,tz)]))})
   const obs=await p.evaluate(()=>({...window.calls})),valid=2*n-(edges?2:0)
   if(mode==='before'){if(en&&valid)A(obs.direct>=valid&&obs.direct%valid===0);else A.equal(obs.direct,0)}
   else if(en&&valid){A.equal(obs.direct,0);A.equal(obs.constructed,obs.batches,'one explicit formatter per observed formatting microtask batch');A(obs.format>=valid&&obs.format%valid===0);if(n>=8)A(obs.format>=3*obs.constructed,'bulk labels must share each formatter by at least 3:1 on this fixture')}else A.deepEqual(obs,{direct:0,constructed:0,format:0,batches:0,selfMs:0})
   console.log('PASS',mode,'catalog date rows',n,lang,tz,'edges',edges,JSON.stringify(obs),'network',log.join(','))
  }
  if(en&&edges){
   await modal.getByRole('button',{name:'Close',exact:true}).click();await frame(p)
   await p.getByRole('button',{name:'EN',exact:true}).click()
   await p.getByRole('button',{name:'中文（简体）',exact:true}).click()
   await p.getByRole('button',{name:'浏览课程',exact:true}).waitFor()
   await p.evaluate(()=>{window.calls={direct:0,constructed:0,format:0,batches:0,selfMs:0}})
   await p.getByRole('button',{name:'浏览课程',exact:true}).click()
   const zh=p.locator('.modal-shell').filter({has:p.getByRole('heading',{name:'课程商店',exact:true})})
   await zh.locator('.course-store-card').last().waitFor();await frame(p)
   const labels=await zh.locator('.course-store-card').allInnerTexts()
   rows.forEach((r,j)=>{for(const d of [r.startDate,r.endDate].filter(Boolean))A(labels[j].includes(expected(d,'America/Los_Angeles',false)))})
   A.deepEqual(await p.evaluate(()=>({...window.calls})),{direct:0,constructed:0,format:0,batches:0,selfMs:0})
   console.log('PASS',mode,'same page language switch en→zh, no English native date formatting')
  }
  A.deepEqual(log,['own','catalog']);A.deepEqual(errors,[])
 }finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{
 for(const n of [1,10,20])await run(b,n,'en-US');await run(b,4,'en-US',true);await run(b,4,'zh-CN',true)
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
