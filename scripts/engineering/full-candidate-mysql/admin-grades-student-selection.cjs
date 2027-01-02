// node admin-grades-student-selection.cjs DIST before|after [case ...]
// Synthetic, fully intercepted course grades UI. The only POSTs allowed compute analytics.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const [dir,mode,...only]=process.argv.slice(2),after=mode==='after',dist=path.resolve(dir)
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39693',ca='/api/teachers/analytics/course/51',cp='/api/teachers/analytics/class-performance/51',
 rank=ca+'/students',radar='/api/teachers/ability/radar',cmp=radar+'/compare',ins='/api/teachers/ability/dimension-insights'
const cases=['dropdown','late','ABA','error','current503','compare','clear','unmount','sequential','toggle']
async function run(b,name){
 assert(cases.includes(name));const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}}),reads=[],calls=[],bad=[],errors=[]
 let open,held=new Promise(r=>open=r)
 const fixed=after,comparison=name==='compare',dropdown=name==='dropdown',R=comparison?'C':'R'
 try{
  p.setDefaultTimeout(12000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}
   window.__delivered=[]
   const send=XMLHttpRequest.prototype.send
   XMLHttpRequest.prototype.send=function(...args){
    this.addEventListener('loadend',()=>{const tag=this.getResponseHeader('X-Fixture-Tag');if(tag)setTimeout(()=>window.__delivered.push(tag),0)},{once:true})
    return send.apply(this,args)
   }
  })
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
   if(u.origin!==origin||!(m==='GET'||(m==='POST'&&[ins,cmp].includes(k)))||/export|download/i.test(k)&&k.startsWith('/api/')){bad.push([m,k]);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}});reads.push(m+' '+k+u.search)
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
   if(k===ca)return ok({totalStudents:3,totalAssignments:4,averageScore:81.6})
   if(k===cp)return ok({gradeDistribution:[]})
   if(k===rank&&u.searchParams.get('sortBy')==='radar')return ok({items:[41,42,43].map(id=>({studentId:id,studentName:'Student '+id})),total:3})
   if([radar,cmp,ins].includes(k)){
    const isGet=k===radar,t=isGet?'R':k===cmp?'C':'I',params=isGet?Object.fromEntries(u.searchParams):req.postDataJSON(),id=params.studentId
    assert.equal(m,isGet?'GET':'POST');assert.deepEqual(params,isGet?{courseId:'51',studentId:id}:{courseId:'51',studentId:id,includeClassAvg:'both'});assert(['41','42','43'].includes(id))
    const prefix=t+id+'-',seq=1+calls.filter(s=>s.startsWith(prefix)).length,tag=prefix+seq;calls.push(tag)
    const delay=name==='sequential'?t==='R'&&id==='41'&&seq===2:id==='42'&&seq===1&&(name!=='toggle'||t!=='C')
    if(delay){
     await held
     if(name==='error'||name==='current503')return r.fulfill({status:503,headers:{'X-Fixture-Tag':tag},json:{message:'Synthetic '+tag}})
    }
    const data=t==='I'?{items:[{name:tag,analysis:tag,suggestion:'fixture'}]}:t==='C'?{dimensions:[tag],seriesA:{studentScores:[81]},seriesB:{studentScores:[80]}}:{dimensions:[tag],studentScores:[81],classAvgScores:[63]}
    return r.fulfill({headers:{'X-Fixture-Tag':tag},json:{code:200,data}})
   }
   if(k===rank||k==='/api/admin/ability-reports'||k==='/api/assignments')return ok({items:[],total:0})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),row=id=>main.locator('li').filter({hasText:'Student '+id}).getByRole('button'),
   select=main.locator('button.ui-pill--select').filter({hasText:/Student|选择学生/}).first(),
   choose=async id=>{await select.click();const menu=p.locator('.ui-popover-menu');await (id?menu.getByRole('button',{name:'Student '+id,exact:true}):menu.getByRole('button').first()).click()},
   titles=t=>main.locator('.collapse-title').filter({hasText:t}),visible=async t=>titles(t).first().waitFor(),
   count=async prefix=>main.locator('input[name'+(prefix==='legend'?'^="legend-"':'="admin-insights"')+']').count(),
   waitCalls=async(...tags)=>{for(let i=0;i<400;i++){if(tags.every(k=>calls.includes(k)))return;await new Promise(r=>setTimeout(r,20))}throw Error('missing '+tags+' in '+calls)}
  const release=async(...tags)=>{
   open();await p.waitForFunction(ts=>ts.every(t=>window.__delivered.includes(t)),tags,{timeout:12000});await p.waitForLoadState('networkidle')
  }
  await p.goto(origin+'/admin/courses/51?tab=grades',{waitUntil:'networkidle'});await visible('R41-1');await visible('I41-1')
  if(comparison){await main.getByText('开启对比',{exact:true}).locator('..').getByRole('button').click();await visible('C41-1');await visible('I41-2')}
  const seedI=comparison?'I41-2':'I41-1'
  if(name==='sequential'){
   const refresh=main.locator('button').filter({hasText:'刷新'}).first()
   await refresh.click();await waitCalls('R41-2');await row(42).click();await visible('R42-1');await visible('I42-1')
   await release('R41-2');
   await visible(fixed?'R42-1':'R41-2');await visible(fixed?'I42-1':'I42-2')
   assert.deepEqual(calls.slice().sort(),['R41-1','I41-1','R41-2','R42-1','I42-1',...(!fixed?['I42-2']:[])].sort())
   assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);console.log(JSON.stringify({mode,name,calls,allApi:reads.length,pageErrors:0,unexpected:0}));return
  }
  if(dropdown)await choose('42');else await row(42).click()
  await waitCalls(R+'42-1',...(!dropdown||fixed?['I42-1']:[]))
  if(fixed){assert.equal(await count('legend'),0);assert.equal(await count('insights'),0)}
  else {await visible(R+'41-1');await visible(seedI)}
  if(name==='toggle'){
   await main.getByText('开启对比',{exact:true}).locator('..').getByRole('button').click()
   await visible('C42-1');await visible('I42-2');await release('R42-1','I42-1')
   await visible(fixed?'C42-1':'R42-1');await visible(fixed?'I42-2':'I42-1')
   assert.deepEqual(calls.slice().sort(),['R41-1','I41-1','R42-1','I42-1','C42-1','I42-2'].sort())
   assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);console.log(JSON.stringify({mode,name,calls,allApi:reads.length,pageErrors:0,unexpected:0}));return
  }
  const change=!['dropdown','clear','unmount','current503'].includes(name)
  if(change){await row(43).click();await visible(R+'43-1');await visible('I43-1')}
  if(name==='ABA'){await row(42).click();await visible('R42-2');await visible('I42-2')}
  if(name==='clear')await choose(null)
  if(name==='unmount'){await main.locator('button[aria-pressed]').filter({hasText:'学生'}).click();await row(42).waitFor({state:'detached'})}
  await release(R+'42-1',...(!dropdown||fixed?['I42-1']:[]))
  if(name==='unmount'){assert.equal(await row(42).count(),0)}
  else if(name==='clear'){assert.equal(await count('legend'),fixed?0:1);assert.equal(await count('insights'),0);assert.equal(await main.locator('button').filter({hasText:'导出当前学生'}).isDisabled(),true)}
  else if(name==='current503'){assert.equal(await count('legend'),fixed?0:1);assert.equal(await count('insights'),0)}
  else if(name==='error'){await visible(R+'43-1');if(fixed)await visible('I43-1');else assert.equal(await count('insights'),0)}
  else {const target=fixed&&change?(name==='ABA'?'42-2':'43-1'):'42-1';await visible(R+target);await visible(dropdown&&!fixed?seedI:'I'+target)}
  const expected=['R41-1','I41-1',...(comparison?['C41-1','I41-2']:[]),R+'42-1',...(!dropdown||fixed?['I42-1']:[]),...(change?[R+'43-1','I43-1']:[]),...(name==='ABA'?['R42-2','I42-2']:[])]
  assert.deepEqual(calls.slice().sort(),expected.sort());assert.deepEqual(errors,[]);assert.deepEqual(bad,[])
  console.log(JSON.stringify({mode,name,calls,allApi:reads.length,pageErrors:0,unexpected:0}))
 }finally{open();await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{for(const s of only.length?only:cases)await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
