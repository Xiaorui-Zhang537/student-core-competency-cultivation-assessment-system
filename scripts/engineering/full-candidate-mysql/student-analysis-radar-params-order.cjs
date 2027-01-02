// node student-analysis-radar-params-order.cjs <dist> before|after [case ...]
// Browser-only synthetic enrolled course and assignment filters. Intercept every request, including read-only analytics POSTs.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir,mode,...only]=process.argv.slice(2)
assert.ok(dir && ['before','after'].includes(mode))
const fixed=mode==='after',dist=path.resolve(dir),origin='http://127.0.0.1:39077'
const scenarios={
 // Each action is one ordinary change via the rendered controls. N holds both analytics reads from action N.
 modeOn:{steps:['on'],N:0}, modeOff:{steps:['on','off'],N:1},
 modeABA:{steps:['on','off','on'],N:1},
 preFrame:{steps:['on','off'],N:1,preFrame:true},
 retainSets:{steps:['on','A71','B72','off'],N:3},
 average:{steps:['on','avgA','avgB'],N:2},
 averageABA:{steps:['on','avgA','avgNone','avgA'],N:2},
 setA:{steps:['on','A71','A72'],N:2},
 setB:{steps:['on','B71','B72'],N:2},
 setABA:{steps:['on','A71','A71','A71'],N:2},
 mixed:{steps:['on','B72','A71'],N:2,fail:['I']},
 old503:{steps:['on','avgA','avgBoth'],N:2,fail:['C','I']},
 current503:{steps:['on','avgB'],N:2,fail:['C','I']},
}
function latch(){let open;const wait=new Promise(r=>open=r);return {open,wait}}
async function until(f,msg){for(let i=0;i<800;i++){if(await f())return;await new Promise(r=>setTimeout(r,30))}throw Error(msg)}
async function run(browser,name){
 const {steps,N,fail=[],preFrame=false}=scenarios[name],gate=latch(),calls=[],options=[],unexpected=[],errors=[]
 let stage=0
 const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1300,height:900}})
 const p=await ctx.newPage();p.setDefaultTimeout(25000)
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
  if(k==='/api/students/my-courses/paged')return ok({items:[{id:101,title:'Course 101'}],total:1})
  if(k==='/api/students/assignments'){options.push(Object.fromEntries(u.searchParams));return ok({items:[71,72].map(id=>({id,title:'Assignment '+id})),total:2})}
  if(!(cmp||rad||ins))return ok(/unread.*count/.test(k)?0:[])
  assert.equal(post,!rad)
  const params=post?req.postDataJSON():Object.fromEntries(u.searchParams),t=rad?'R':cmp?'C':'I',at=stage,tag=t+at
  calls.push({at,t,params})
  if(at===N)await gate.wait
  const failure=at===N&&fail.includes(t),sc=40+at,dimension='radar-'+tag
  const data=ins?{items:[{name:'insight-'+tag,scoreA:sc,analysis:tag,suggestion:'synthetic'}]}
    :cmp?{dimensions:[dimension],seriesA:{studentScores:[sc],classAvgScores:[sc+1]},seriesB:{studentScores:[sc+2],classAvgScores:[sc+3]}}
    :{dimensions:[dimension],studentScores:[sc],classAvgScores:[sc+1]}
  return r.fulfill({status:failure?503:200,headers:{'X-Fixture-Key':tag},json:{code:failure?503:200,data:failure?null:data}})
 })
 const csvBtn=p.getByRole('button',{name:'Export CSV',exact:true}).first()
 const readCSV=async()=>{await p.evaluate(()=>{window.__csv=null});await csvBtn.evaluate(b=>b.click());return p.evaluate(async()=>window.__csv?{file:window.__csv.file,text:await window.__csv.content}:null)}
 const label=s=>p.locator('.collapse-title').getByText(s,{exact:true}).first()
 const states=[{compare:false,avg:'both',A:[],B:[]}]
 for(const a of steps){
  const q=structuredClone(states.at(-1))
  if(a==='on'||a==='off')q.compare=a==='on'
  else if(a.startsWith('avg'))q.avg={avgNone:'none',avgBoth:'both',avgA:'A',avgB:'B'}[a]
  else{const id=Number(a.slice(1)),xs=q[a[0]];if(xs.includes(id))xs.splice(xs.indexOf(id),1);else xs.push(id)}
  states.push(q)
 }
 const radar=i=>(states[i].compare?'C':'R')+i
 const pair=i=>[radar(i),'I'+i]
 const press=async a=>{
  if(a==='on'||a==='off'){await p.locator('button[aria-pressed="'+(a==='on'?'false':'true')+'"]').first().click();return}
  if(a.startsWith('avg')){
   await p.locator('button.ui-pill--select').nth(1).click()
   const ix={avgBoth:0,avgA:1,avgB:2,avgNone:3}[a]
   await p.locator('.ui-popover-menu').getByRole('button').nth(ix).click();return
  }
  const pick=p.locator('.ms-compact button.ui-pill--select').nth(a[0]==='A'?0:1)
  // A chip inside this button has its own remove action; use the dropdown arrow.
  const box=await pick.boundingBox();assert.ok(box);await pick.click({position:{x:box.width-12,y:box.height/2}})
  await p.locator('.ui-popover-menu label').filter({hasText:'Assignment '+a.slice(1)}).click()
  await p.keyboard.press('Escape')
 }
 const settled=async i=>p.waitForFunction(ks=>ks.every(k=>window.__delivered.includes(k)),pair(i),{polling:50,timeout:25000})
 const check=async(ri,ii,checkLegend=true)=>{
  const wide=ri!==null&&fixed&&states[ri].compare,sc=40+ri
  const header=wide?'dimension,"A - Student","A - Class","B - Student","B - Class"':'dimension,student,class'
  const bc=ri===null?null:{file:'student_radar_101.csv',text:header+'\n'+[`"radar-${radar(ri)}"`,sc,sc+1,...(wide?[sc+2,sc+3]:[])].join(',')}
  assert.deepEqual(await readCSV(),bc,'CSV')
  if(ii===null)assert.equal(await p.locator('input[name="student-insights"]').count(),0,'insights must be empty')
  else await label('insight-I'+ii).waitFor()
  if(checkLegend){if(ri!==null)await label('radar-'+radar(ri)).waitFor();else assert.equal(await p.locator('input[name^="legend-"]').count(),0,'legend must be empty')}
 }
 try{
  await p.goto(origin+'/student/analysis',{waitUntil:'domcontentloaded'})
  // DOMContentLoaded precedes the lazy route and enrolled-course bootstrap on a cold build.
  await p.locator('button.ui-pill--select').first().getByText('Course 101',{exact:true}).waitFor({timeout:45000})
  for(let i=0;i<states.length;i++){
   stage=i
   const pause=preFrame&&i===N+1
   if(pause)await p.evaluate(()=>document.addEventListener('click',()=>{
    // Model an ordinary delayed frame: throttle callbacks only after the real toggle click begins.
    const original=window.requestAnimationFrame,held=[];let resumed=false
    window.requestAnimationFrame=cb=>original.call(window,ts=>resumed?cb(ts):held.push([cb,ts]))
    window.__resume=()=>{resumed=true;window.requestAnimationFrame=original;for(const [cb,ts] of held)cb(ts)}
   },{capture:true,once:true}))
   if(i)await press(steps[i-1])
   if(pause){
    gate.open();await settled(N);assert.equal(calls.filter(c=>c.at===i).length,0,'replacement not issued yet')
    await check(fixed?null:N,fixed?null:N)
    await p.evaluate(()=>window.__resume())
   }
   await until(()=>calls.filter(c=>c.at===i).length>=2,'missing requests at '+i)
   if(i===N){
    if(i)await check(fixed?null:i-1,fixed?null:i-1)
   }else{
    await settled(i);await check(i,i)
   }
  }
  gate.open();await settled(N)
  const last=steps.length, expected=(fixed||preFrame)&&N!==last?last:N, failed=expected===N
  await check(failed&&fail.includes(radar(N)[0])?null:expected,failed&&fail.includes('I')?null:expected,fixed||!failed||!fail.length)
  for(let i=0;i<states.length;i++){
   const q=states[i],rp={courseId:'101'},ip={courseId:'101',includeClassAvg:q.avg}
   if(q.compare)rp.includeClassAvg=q.avg
   for(const s of ['A','B']){
    const ids=q[s],ik=q.compare?ids:q.A
    if(q.compare&&ids.length)rp['assignmentIds'+s]=ids
    if(ik.length)ip['assignmentIds'+s]=ik
   }
   assert.deepEqual(calls.filter(c=>c.at===i).sort((a,b)=>a.t.localeCompare(b.t)),[{at:i,t:radar(i)[0],params:rp},{at:i,t:'I',params:ip}].sort((a,b)=>a.t.localeCompare(b.t)))
  }
  assert.deepEqual(options,steps.filter(a=>a==='on').map(()=>({courseId:'101',page:'1',size:'1000'})))
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
  console.log(JSON.stringify({mode,name,calls,optionReads:options.length,pageErrors:0,unexpected:0}))
 }catch(e){console.error(JSON.stringify({name,stage,calls,options,delivered:await p.evaluate(()=>window.__delivered).catch(()=>[]),unexpected,errors}));throw e}finally{gate.open();await ctx.close()}
}
;(async()=>{const bin=process.env.CHROMIUM_EXECUTABLE?null:(await import('@sparticuz/chromium')).default
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||await bin.executablePath(),args:bin?.args||['--no-sandbox','--disable-dev-shm-usage']})
 try{for(const name of only.length?only:Object.keys(scenarios))await run(browser,name)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
