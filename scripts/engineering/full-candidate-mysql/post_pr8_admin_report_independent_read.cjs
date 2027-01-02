// Normal compiled admin report route, mocked synthetic GETs only.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [distArg,mode]=process.argv.slice(2),after=mode==='after'
assert(['before','after'].includes(mode))
const dist=path.resolve(distArg),origin='http://127.0.0.1:39638',as='/api/assignments',report='/api/admin/ability-reports'
function gate(){let open;return {wait:new Promise(r=>open=r),open:()=>open()}}
async function run(b,kind){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1360,height:900}})
 p.setDefaultTimeout(15000)
 const reqs=[],errors=[],blocked=[],a=gate(),rpt=gate(),late=gate()
 const rowData=title=>({items:[{id:101,title,studentId:22,assignmentId:1,createdAt:'2026-01-01'}],total:1,totalPages:1})
 const main=p.getByRole('main'),cell=t=>main.getByRole('cell').getByText(t,{exact:true})
 const retryAssignments=main.getByRole('button',{name:'重试作业选项',exact:true}),alert=main.getByRole('alert')
 const wait=async(f,label)=>{let end=Date.now()+15000;while(!await f()){assert(Date.now()<end,label);await new Promise(r=>setTimeout(r,25))}}
 let ac=0,rc=0,sc=0
 try{
 await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
 if(kind==='same-query')await p.addInitScript(()=>{const set=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window);let cb=null;window.holdSearch=false;window.setTimeout=(fn,ms,...args)=>{if(!window.holdSearch||ms!==350)return set(fn,ms,...args);cb=()=>fn(...args);return -1};window.clearTimeout=id=>{if(id===-1)cb=null;else clear(id)};window.fireSearch=()=>{const f=cb;cb=null;if(f)f();return !!f}})
 p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',w=>w.close())
 await p.route('**/*',async r=>{
 const req=r.request(),u=new URL(req.url()),k=u.pathname
 if(req.method()!=='GET'||u.origin!==origin){blocked.push([req.method(),k]);return r.abort()}
 if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
 const ok=data=>r.fulfill({json:{code:200,data}})
 if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
 if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Demo course'}})
 if(k===as){assert.equal(u.searchParams.get('courseId'),'51');ac++;reqs.push('assignment:'+ac);if(kind==='assignment') {if(ac===1){await a.wait;return r.fulfill({status:503,json:{message:'Fixture assignment unavailable'}})}}return ok({items:[{id:1,title:'Task '+ac}],total:1,totalPages:1})}
 if(k===report){
   const size=u.searchParams.get('size'),q=u.searchParams.get('search')||''
   if(size==='1')return ok({items:[],total:1,totalPages:1})
   assert.equal(u.searchParams.get('courseId'),'51');rc++;reqs.push('report:'+rc+':'+q)
   if(kind==='report'&&rc===1){await rpt.wait;return r.fulfill({status:503,json:{message:'Fixture report unavailable'}})}
   if(kind==='malformed'&&rc===1)return ok({items:null,total:0})
   if(kind==='same-query'&&q==='B'){const request=++sc;if(request===1)await late.wait;if(request===1&&!after)return r.fulfill({status:503,json:{message:'Fixture old same query'}});return ok(rowData('B:'+request))}
   return ok(rowData('Report '+rc))
 }
 return ok(/unread.*count/i.test(k)?0:[])
 })
 await p.goto(origin+'/admin/courses/51?tab=reports',{waitUntil:'domcontentloaded'})
 await wait(()=>ac>0,'assignment mount')
 if(kind==='assignment'){
   if(after)await cell('Report 1').waitFor()
   else assert.equal(rc,0)
   a.open();await cell('Report 1').waitFor()
   if(after){await retryAssignments.waitFor();await retryAssignments.click();await cell('Task 2').first().waitFor();assert.equal(rc,1);assert.equal(ac,2)}
   else{assert.equal(await retryAssignments.count(),0);assert.equal(ac,1)}
 }else if(kind==='report'||kind==='malformed'){
   if(kind==='report'){await wait(()=>rc===1,'report mount');rpt.open()}
   if(kind==='report'||after){
     await alert.waitFor();await alert.getByRole('button',{name:'重试',exact:true}).click();await cell('Report 2').waitFor()
     assert.equal(rc,2);assert.equal(ac,after?1:2)
   }else{
     await main.getByRole('table').getByRole('status').waitFor();assert.equal(await alert.count(),0);assert.equal(rc,1)
   }
 }else{
   await cell('Report 1').waitFor();await p.evaluate(()=>{window.holdSearch=true})
   await main.getByPlaceholder('搜索学生姓名/学号',{exact:true}).fill('B')
   await main.getByRole('button',{name:'刷新',exact:true}).last().click();await wait(()=>sc===1,'search refresh')
   const fired=await p.evaluate(()=>window.fireSearch())
   assert.equal(fired,!after)
   if(!after){await cell('B:2').waitFor();late.open();await alert.getByText('Fixture old same query',{exact:true}).waitFor();assert.equal(sc,2)}
   else{late.open();await cell('B:1').waitFor();assert.equal(sc,1);assert.equal(await alert.count(),0)}
 }
 assert.deepEqual(blocked,[]);assert.deepEqual(errors,[])
 console.log('PASS',mode,kind,JSON.stringify({assignmentReads:ac,reportReads:rc,reqs}))
 }finally{a.open();rpt.open();late.open();await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{for(const k of ['assignment','report','malformed','same-query'])await run(b,k)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
