// node admin-lesson-notes-read-order.cjs DIST before|after
// Real compiled admin UI, local synthetic responses only. No export, download or mutation.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39690',notes='/api/admin/courses/51/lesson-notes'
const row=(mark,lessonId=17)=>({studentId:1,lessonId,studentName:'Synthetic',notes:mark})
const response=(mark,total=41,size=20,lesson=17)=>({items:mark?[row(mark,lesson)]:[],total,totalPages:Math.max(1,Math.ceil(total/size))})
async function run(b,scenario){
 const p=await b.newPage({reducedMotion:'reduce',serviceWorkers:'block',viewport:{width:1280,height:900}})
 const requests=[],pending=[],errors=[],writes=[],external=[]
 let hold=false
 try{
  p.setDefaultTimeout(6500)
  await p.addInitScript(()=>{
   localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture')
   window.EventSource=class{addEventListener(){}close(){}}
   // Hold only the 300 ms debounce in the two clock-sensitive scenarios.
   const set=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window)
   let next=-1; const timers=new Map()
   window.holdDebounce=false
   window.setTimeout=(fn,ms,...args)=>{
    if(ms!==300||!window.holdDebounce)return set(fn,ms,...args)
    const id=next--;timers.set(id,()=>fn(...args));return id
   }
   window.clearTimeout=id=>{if(!timers.delete(id))clear(id)}
   window.flushDebounce=()=>{const jobs=Array.from(timers.values());timers.clear();jobs.forEach(f=>f());return jobs.length}
   const open=XMLHttpRequest.prototype.open;window.notesDone=0
   XMLHttpRequest.prototype.open=function(method,url,...rest){
    if(String(url).split('?')[0].endsWith('/lesson-notes'))this.addEventListener('loadend',()=>window.notesDone++,{once:true})
    return open.call(this,method,url,...rest)
   }
  })
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname
   if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
   if(u.origin!==origin){external.push(k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   requests.push(k+u.search)
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k===notes){
    if(!hold)return ok(response('Seed row'))
    pending.push({r,page:Number(u.searchParams.get('page')),size:Number(u.searchParams.get('size')),q:u.searchParams.get('q'),lesson:u.searchParams.get('lessonId')});return
   }
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Demo course'}})
   if(k==='/api/lessons/course/51')return ok([{id:17,title:'Lesson A'},{id:18,title:'Lesson B'}])
   if(k.includes('/students')||k.includes('/assignments')||k.includes('/ability-reports'))return ok({items:[],total:0,totalPages:1})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),input=main.getByPlaceholder('搜索笔记/姓名/学号')
  const text=s=>main.locator('table').getByText(s,{exact:true})
  const alert=s=>main.getByRole('alert').getByText(s,{exact:true})
  await p.goto(origin+'/admin/courses/51?tab=content',{waitUntil:'networkidle'})
  await text('Seed row').waitFor()
  hold=true
  const read=async(i,q,lesson='17',page=1,size=20)=>{
   const end=Date.now()+6500;while(!pending[i]&&Date.now()<end)await new Promise(r=>setTimeout(r,10))
   assert.deepEqual(pending[i]&&[pending[i].q,pending[i].lesson,pending[i].page,pending[i].size],[q,lesson,page,size])
  }
  const finish=async(i,mark,total=41)=>{
   const reached=await p.evaluate(()=>window.notesDone)+1
   await pending[i].r.fulfill(mark===null?{status:503,json:{message:'Synthetic failure'}}:{json:{code:200,data:response(mark,total,pending[i].size,Number(pending[i].lesson))}})
   await p.waitForFunction(n=>window.notesDone>=n,reached)
   await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  }
  const lesson=async(name)=>{await main.locator('button.ui-pill--select').filter({hasText:'Lesson A'}).click();await p.locator('.ui-popover-menu').getByRole('button',{name,exact:true}).click()}
  if(scenario==='unmount'){
   await p.evaluate(()=>window.holdDebounce=true);await input.fill('Later')
   await main.locator('button[aria-pressed]').filter({hasText:'学生'}).click()
   await input.waitFor({state:'detached'})
   assert.equal(await p.evaluate(()=>window.flushDebounce()),after?0:1)
   if(!after){await read(0,'Later');await finish(0,'Late')}
  }else if(scenario==='page-filter'){
   await main.getByRole('button',{name:'20',exact:true}).click()
   await p.locator('.ui-popover-menu').getByRole('button',{name:'10',exact:true}).click();await read(0,null,'17',1,10);await finish(0,'Small page')
   await main.locator('button.pg-btn').nth(2).click();await read(1,null,'17',2,10)
   await lesson('Lesson B');await read(2,null,'18',1,10);await finish(2,'New lesson',5)
   await finish(1,'Old page',55);await text(after?'New lesson':'Old page').waitFor()
   assert.equal((await main.locator('.pg-current').locator('..').innerText()).replace(/\s/g,''),after?'1/1':'1/6')
  }else{
   await input.fill('A');await read(0,'A')
   if(scenario==='gap'){await p.evaluate(()=>window.holdDebounce=true)}
   await input.fill('B')
   if(scenario==='gap'){
    await finish(0,'Old gap')
    if(after){assert.equal(await text('Old gap').count(),0);assert.equal(await main.locator('table').count(),0)}
    else await text('Old gap').waitFor()
    assert.equal(await p.evaluate(()=>window.flushDebounce()),1)
   }
   await read(1,'B')
   if(scenario==='aba'){
    await input.fill('A');await read(2,'A');await finish(2,'Latest A')
    await finish(1,'Middle B');await finish(0,'Old A');await text(after?'Latest A':'Old A').waitFor()
   }else if(scenario==='current-error'){
    await finish(1,null);await alert('Synthetic failure').waitFor();await finish(0,'Old A')
    await alert('Synthetic failure').waitFor()
    await main.getByRole('alert').getByRole('button',{name:'重试'}).click();await read(2,'B');await finish(2,'',0);await main.locator('table').waitFor()
    assert.equal(await text('Old A').count(),0)
   }else if(scenario==='pending'){
    await finish(0,'Old A')
    if(after)assert.equal(await main.locator('table').count(),0);else await text('Old A').waitFor()
    await finish(1,'Newest B');await text('Newest B').waitFor()
   }else{
    await finish(1,'Newest B');await text('Newest B').waitFor()
    if(scenario!=='gap'){
     const fail=scenario==='late-error';await finish(0,fail?null:'Old A')
     if(fail&&!after)await alert('Synthetic failure').waitFor()
     else await text(after?'Newest B':'Old A').waitFor()
    }
   }
  }
  await p.waitForLoadState('networkidle');assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  assert(!requests.some(k=>/export|download/i.test(k)))
  console.log(mode,scenario,JSON.stringify({queries:pending.map(({q,lesson,page,size})=>[q,lesson,page,size]),requests:requests.sort(),writes,errors}))
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']})
 try{for(const s of ['late-success','late-error','gap','pending','aba','current-error','page-filter','unmount'])await run(b,s)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
