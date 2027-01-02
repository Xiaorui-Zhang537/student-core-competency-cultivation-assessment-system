// node student-analysis-radar-course-order.cjs <dist> before|after [case ...]
// Browser-only synthetic enrolled courses. Intercept every request, including read-only analytics POSTs.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir,mode,...only]=process.argv.slice(2)
assert.ok(dir && ['before','after'].includes(mode))
const fixed=mode==='after',dist=path.resolve(dir),origin='http://127.0.0.1:39077'
const cases=['success','errors','mixed','ABA','compare','current503','pending','unmount']
function latch(){let open;const wait=new Promise(r=>open=r);return {open,wait}}
async function until(f,msg){for(let i=0;i<400;i++){if(await f())return;await new Promise(r=>setTimeout(r,30))}throw Error(msg)}
async function run(browser,name){
 assert.ok(cases.includes(name));const compare=name==='compare',gate=latch(),calls=[],counts=new Map(),unexpected=[],errors=[]
 const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1300,height:900}})
 const p=await ctx.newPage();p.setDefaultTimeout(14000)
 await p.addInitScript(o=>{
  if(location.origin!==o)return
  localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture')
  window.EventSource=class{close(){} addEventListener(){}}
  window.__delivered=[]
  const send=XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send=function(...a){this.addEventListener('loadend',()=>{const key=this.getResponseHeader('X-Fixture-Key');if(key)setTimeout(()=>window.__delivered.push(key),0)},{once:true});return send.apply(this,a)}
  // Capture the file produced by the real button without downloading it outside this isolated context.
  const urls=new Map(),make=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL),click=HTMLAnchorElement.prototype.click
  URL.createObjectURL=b=>{const u=make(b);urls.set(u,b);return u};URL.revokeObjectURL=u=>{urls.delete(u);revoke(u)}
  HTMLAnchorElement.prototype.click=function(){if(this.download&&urls.has(this.href)){const b=urls.get(this.href);window.__csv={file:this.download,content:b.text()};return}return click.call(this)}
 },origin)
 p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
 await p.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url()),k=u.pathname
  if(u.origin!==origin){unexpected.push(u.origin);return r.abort()}
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
  const post=req.method()==='POST',cmp=k==='/api/ability/student/radar/compare',rad=k==='/api/ability/student/radar',ins=k==='/api/ability/student/dimension-insights'
  if(req.method()!=='GET'&&!(post&&(cmp||ins))){unexpected.push(req.method()+':'+k);return r.abort()}
  const ok=data=>r.fulfill({json:{code:200,data}})
  if(k==='/api/users/profile')return ok({id:12,role:'STUDENT',username:'Synthetic'})
  if(k==='/api/students/my-courses/paged')return ok({items:[101,102,103].map(id=>({id,title:'Course '+id})),total:3})
  if(!(cmp||rad||ins))return ok(/unread.*count/.test(k)?0:[])
  assert.equal(post,!rad)
  const params=post?req.postDataJSON():Object.fromEntries(u.searchParams),id=String(params.courseId),t=rad?'R':cmp?'C':'I'
  assert.ok(['101','102','103'].includes(id));assert.deepEqual(params,rad?{courseId:id}:{courseId:id,includeClassAvg:'both'})
  const key=t+id,seq=(counts.get(key)||0)+1;counts.set(key,seq)
  const tag=key+'v'+seq;calls.push(tag)
  const held=id==='102'&&seq===1
  if(held)await gate.wait
  const failure=held&&(name==='errors'||name==='current503'||name==='mixed'&&ins)
  const sc=Number(id)-60+seq, dimension='radar-'+tag
  const data=ins?{items:[{name:'insight-'+tag,scoreA:sc,analysis:tag,suggestion:'synthetic'}]}
    :cmp?{dimensions:[dimension],seriesA:{studentScores:[sc],classAvgScores:[sc+1]},seriesB:{studentScores:[sc+2],classAvgScores:[sc+3]}}
    :{dimensions:[dimension],studentScores:[sc],classAvgScores:[sc+1]}
  return r.fulfill({status:failure?503:200,headers:{'X-Fixture-Key':tag},json:{code:failure?503:200,data:failure?null:data}})
 })
 const select=p.locator('button.ui-pill--select').first(),csvBtn=p.getByRole('button',{name:'Export CSV',exact:true}).first()
 const rc=compare?'C':'R',tag=(t,id,seq)=>t+id+'v'+seq
 const readCSV=async()=>{await p.evaluate(()=>{window.__csv=null});await csvBtn.evaluate(b=>b.click());return p.evaluate(async()=>window.__csv?{file:window.__csv.file,text:await window.__csv.content}:null)}
 const csv=(t,id,seq,fileId=id)=>{
  const sc=id-60+seq,wide=fixed&&t==='C'
  const header=wide?'dimension,"A - Student","A - Class","B - Student","B - Class"':'dimension,student,class'
  const row=[`"radar-${tag(t,id,seq)}"`,sc,sc+1,...(wide?[sc+2,sc+3]:[])]
  return {file:'student_radar_'+fileId+'.csv',text:header+'\n'+row.join(',')}
 }
 const choose=async id=>{await select.click();await p.locator('.ui-popover-menu').getByRole('button',{name:'Course '+id,exact:true}).click()}
 const settled=async(...keys)=>{await p.waitForFunction(ks=>ks.every(k=>window.__delivered.includes(k)),keys,{polling:50,timeout:20000})}
 const label=(s)=>p.locator('.collapse-title').getByText(s,{exact:true}).first()
 try{
  await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
  await settled('R101v1','I101v1');await label('insight-I101v1').waitFor()
  assert.deepEqual(await readCSV(),csv('R',101,1))
  if(compare){
   await p.locator('button[aria-pressed="false"]').first().click()
   await settled('C101v1','I101v2');await label('insight-I101v2').waitFor()
   assert.deepEqual(await readCSV(),csv('C',101,1))
  }
  await choose(102);await until(()=>calls.includes(rc+'102v1')&&calls.includes('I102v1'),'held course requests')
  // Before its response, an outgoing course must not be exportable under the new filename.
  assert.deepEqual(await readCSV(),fixed?null:csv(rc,101,1,102));assert.equal(await label('insight-I101v'+(compare?2:1)).count(),0)
  if(name==='unmount'){
   await p.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/student/courses'))
   await p.waitForURL('**/student/courses');await csvBtn.waitFor({state:'detached'})
  }else if(name!=='current503'&&name!=='pending'){
   await choose(103);await settled(rc+'103v1','I103v1');await label('insight-I103v1').waitFor();assert.deepEqual(await readCSV(),csv(rc,103,1))
   if(name==='ABA'){await choose(102);await settled('R102v2','I102v2');await label('insight-I102v2').waitFor()}
  }
  gate.open();await settled(rc+'102v1','I102v1')
  if(name==='unmount'){assert.match(p.url(),/\/student\/courses$/);assert.equal(await csvBtn.count(),0)}
  else{
   const selected=['current503','pending','ABA'].includes(name)?102:103
   assert.match(await select.innerText(),new RegExp('Course '+selected))
   const currentSeq=name==='ABA'?2:1
   const expectCsv=name==='current503'||!fixed&&name==='errors'?null
     :(fixed||name==='pending'?csv(rc,selected,currentSeq):csv(rc,102,1,selected))
   assert.deepEqual(await readCSV(),expectCsv)
   const expectI=name==='current503'||!fixed&&['mixed','errors'].includes(name)?null
     :fixed||name==='pending'?'insight-'+tag('I',selected,currentSeq):'insight-I102v1'
   if(expectI)await label(expectI).waitFor()
   else assert.equal(await p.locator('input[name="student-insights"]').count(),0)
   if(fixed){
    if(name==='current503')assert.equal(await p.locator('input[name^="legend-"]').count(),0)
    else await label('radar-'+tag(rc,selected,currentSeq)).waitFor()
   }
  }
  // Each endpoint's order (including compare) must stay the same under delayed responses.
  const events=[['R',101],['I',101]]
  if(compare)events.push(['C',101],['I',101])
  events.push([rc,102],['I',102])
  if(!['unmount','current503','pending'].includes(name))events.push([rc,103],['I',103])
  if(name==='ABA')events.push([rc,102],['I',102])
  for(const t of ['R','C','I'])assert.deepEqual(calls.filter(k=>k[0]===t).map(k=>k.slice(1,4)),events.filter(e=>e[0]===t).map(e=>String(e[1])))
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
  console.log(JSON.stringify({mode,name,calls,pageErrors:0,unexpected:0}))
 }finally{gate.open();await ctx.close()}
}
;(async()=>{const bin=process.env.CHROMIUM_EXECUTABLE?null:(await import('@sparticuz/chromium')).default
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||await bin.executablePath(),args:bin?.args||['--no-sandbox','--disable-dev-shm-usage']})
 try{for(const name of only.length?only:cases)await run(browser,name)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
