// Synthetic loopback only. Usage: node SCRIPT <built dist> before|after
'use strict'
const assert = require('node:assert/strict'), path = require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const cases=['partial','no-submissions','empty-success','no-course','main-failure','unmount','refresh','metadata-empty','metadata-partial','metadata-no-course','metadata-unmount','metadata-main-failure','metadata-wrong-id','metadata-invalid-date','metadata-null']
const selected=process.argv[4]?process.argv[4].split(','):cases
assert(selected.length && selected.every(x=>cases.includes(x)), 'unknown scenario')
const deadline=(promise,name)=>new Promise((ok,fail)=>{const timer=setTimeout(()=>fail(Error(name+' timed out')),45000);promise.then(v=>{clearTimeout(timer);ok(v)},e=>{clearTimeout(timer);fail(e)})})
const host='http://127.0.0.1:39870',base='/api/assignments/731',rp='/api/courses/22/students?page=1&size=1000'
const sub=base+'/submissions?page=1&size=1000',stat=base+'/submission-stats',gp='/api/grades/assignment/731/page?page=1&size=1000'
const mark='课程学生名单加载失败，当前列表可能缺少部分学生。', empty='暂无提交'
const success=(route,data)=>route.fulfill({json:{code:200,data}})
const failure=route=>route.fulfill({status:503,json:{message:'fixture temporary error'}})
const roster=[{id:101,username:'Roster Alpha'},{id:102,username:'Roster Beta'}]
const submissions=[{id:321,studentId:101,studentName:'Submitted Alpha',status:'submitted'}]
async function run(){
 const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({executablePath:exe||await bin.executablePath(),args:bin?bin.args:['--no-sandbox','--disable-dev-shm-usage'],headless:true})
 try{for(const scenario of selected){
  const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:850}})
  p.setDefaultTimeout(45000)
  const calls=[],posts=[],errors=[],outside=[];let release,hold=false,targetReceived
  const blocked=new Promise(r=>{targetReceived=r});let rosterN=0,mainN=0,metaN=0;const meta=scenario.startsWith('metadata-')
  const root=p.locator('main.flex-1'),warn=root.getByText(mark,{exact:true}),zero=root.getByText(empty,{exact:true}),retry=root.getByRole('button',{name:'重试',exact:true}),rows=root.locator('div.pr-40')
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.EventSource=class{addEventListener(){}close(){}};window.rosterEnds=0;const open=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,url,...args){if(new URL(url,location.href).pathname==='/api/courses/22/students')this.addEventListener('loadend',()=>window.rosterEnds++,{once:true});return open.call(this,m,url,...args)}})
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),k=u.pathname+u.search
   if(u.origin!==host){outside.push(u.origin);return route.abort()}
   if(req.method()!=='GET'){
    posts.push(req.method()+' '+k)
    return scenario==='refresh'&&k===base+'/remind-unsubmitted'&&req.method()==='POST'?success(route,{sent:0}):route.abort()
   }
   if(!u.pathname.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html')
    return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
   }
   if(['/api/courses','/api/assignments'].includes(u.pathname))return success(route,{items:[],page:1,size:10,total:0,totalPages:1})
   if(k==='/api/users/profile')return success(route,{id:12,role:'TEACHER',username:'FixtureTeacher'})
   if([base,rp,sub,stat,gp].includes(k))calls.push(k)
   if(k===base){
    ++metaN
    if(metaN===1 && scenario==='metadata-wrong-id')return success(route,{id:999,courseId:22,dueDate:'2099-01-01'})
    if(metaN===1 && scenario==='metadata-invalid-date')return success(route,{id:731,courseId:22,dueDate:'invalid fixture'})
    if(metaN===1 && scenario==='metadata-null')return success(route,null)
    if(meta && (metaN===1 || (scenario==='metadata-partial' && metaN===2)))return failure(route)
    if(scenario==='metadata-unmount' && metaN===2){targetReceived();await new Promise(r=>release=r)}
    return success(route,{id:731,...(['no-course','metadata-no-course'].includes(scenario)?{}:{courseId:22}),dueDate:scenario==='metadata-empty'?'2000-01-01':'2099-01-01'})
   }
   if(k===stat)return success(route,{totalEnrolled:2,submittedCount:1,unsubmittedCount:1})
   if(k===gp)return success(route,{items:[]})
   if(k===sub){mainN++;if(['main-failure','metadata-main-failure'].includes(scenario)&&mainN===1)return failure(route)
    return success(route,{items:['empty-success','no-submissions','metadata-empty','metadata-no-course'].includes(scenario)?[]:submissions})}
   if(k===rp){
    const n=++rosterN
    if(hold&&n===2){targetReceived();await new Promise(r=>release=r)}
    if(scenario==='empty-success')return success(route,{items:[]})
    if((n===1&&(!meta||scenario==='metadata-partial'))||(n===2&&scenario==='partial'))return failure(route)
    const items=scenario==='refresh'&&n===2?[{id:999,username:'Stale Roster'}]:roster
    return success(route,{items})
   }
   if(/^\/api\/(assignments\/731|courses\/22\/students|grades\/assignment\/731)/.test(k))errors.push('unexpected query '+k)
   return success(route,/unread.*count/i.test(k)?0:[])
  })
  const names=()=>rows.locator('.font-medium').allTextContents()
  const stable=async()=>{await p.waitForFunction(()=>!!document.querySelector('main.flex-1 .pg-current'));await root.getByText('正在加载...', {exact:true}).waitFor({state:'hidden'})}
  try{
   await p.goto(host+'/teacher/assignments/731/submissions',{waitUntil:'domcontentloaded'});await stable()
   let exp=[base,sub,stat,gp,...(scenario==='no-course'||meta?[]:[rp])],expPosts=[]
   if(scenario==='metadata-main-failure'){
    const remind=root.getByRole('button',{name:'提醒未提交'})
    await retry.waitFor();assert(await remind.isDisabled());assert.equal(await warn.count(),0)
    await retry.click();exp.push(sub,stat,gp)
    if(after){
     await root.getByText('Roster Beta',{exact:true}).waitFor();assert.deepEqual(await names(),['Roster Alpha','Roster Beta']);exp.push(base,rp)
    }else{
     await root.getByText('Submitted Alpha',{exact:true}).waitFor();assert.deepEqual(await names(),['Submitted Alpha'])
    }
    assert(await remind.isEnabled());assert.equal(await retry.count(),0);assert.equal(await warn.count(),0)
   }else if(meta){
    const metaWarn=root.getByText('作业信息加载失败，学生名单可能不完整。请重试，确认截止时间后才能发送提醒。',{exact:true})
    const remind=root.getByRole('button',{name:'提醒未提交'})
    const partial=['metadata-partial','metadata-unmount'].includes(scenario)
    if(partial)await root.getByText('Submitted Alpha',{exact:true}).waitFor()
    if(!after){
     assert.equal(await retry.count(),0);assert.equal(await metaWarn.count(),0);assert.equal(await warn.count(),0);assert(await remind.isEnabled())
     if(!partial)await zero.waitFor()
    }else{
     await metaWarn.waitFor();assert.equal(await zero.count(),0);assert(await remind.isDisabled())
     await retry.click();exp.push(base)
     if(scenario==='metadata-unmount'){
      await deadline(blocked,'held metadata request');assert(await retry.isDisabled())
      await root.getByText('作业管理',{exact:true}).first().click();await p.waitForURL('**/teacher/assignments')
      await root.getByRole('button',{name:'创建作业',exact:true}).first().waitFor()
      const done=p.waitForResponse(r=>new URL(r.url()).pathname===base);release();await(await done).finished()
      await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
     }else if(scenario==='metadata-no-course'){
      await zero.waitFor();assert(await remind.isEnabled())
     }else{
      if(scenario==='metadata-partial'){
       await p.waitForFunction(()=>[...document.querySelectorAll('main.flex-1 button')].some(b=>b.textContent.trim()==='重试'&&!b.disabled))
       assert(await metaWarn.isVisible());assert(await remind.isDisabled())
       await retry.click();exp.push(base,rp)
       await p.waitForFunction(()=>[...document.querySelectorAll('main.flex-1 button')].some(b=>b.textContent.trim()==='重试'&&!b.disabled))
       assert(await warn.isVisible());assert(await remind.isEnabled())
       await retry.click()
      }
      await root.getByText('Roster Beta',{exact:true}).waitFor();assert.deepEqual(await names(),['Roster Alpha','Roster Beta'])
      await root.getByText('#22',{exact:true}).waitFor()
      assert.equal(await remind.isDisabled(),scenario==='metadata-empty')
      exp.push(rp)
     }
     assert.equal(await metaWarn.count(),0);assert.equal(await warn.count(),0)
    }
   }else if(scenario==='empty-success'||scenario==='no-course'){
    if(scenario==='empty-success')await zero.waitFor();else await root.getByText('Submitted Alpha',{exact:true}).waitFor()
    assert.equal(await warn.count(),0);assert.equal(await retry.count(),0)
   }else if(scenario==='main-failure'){
    await retry.waitFor();assert.equal(await warn.count(),0);await retry.click()
    await root.getByText('Roster Beta',{exact:true}).waitFor();assert.equal(await warn.count(),0)
    exp.push(sub,stat,rp,gp)
   }else{
    if(scenario!=='no-submissions')await root.getByText('Submitted Alpha',{exact:true}).waitFor()
    if(!after){assert.equal(await retry.count(),0);assert.equal(await warn.count(),0)
     if(scenario==='no-submissions')await zero.waitFor()
    }else{
     await warn.waitFor();assert.equal(await zero.count(),0)
     if(scenario==='partial'){
      const select=root.locator('button.ui-pill--select').first(),search=root.getByPlaceholder('搜索学生姓名')
      await select.click();await p.locator('.ui-popover-menu').getByRole('button',{name:'未提交',exact:true}).click()
      await search.fill('Beta');await root.getByText('Submitted Alpha',{exact:true}).waitFor({state:'hidden'})
      hold=true;await retry.click();await deadline(blocked,'held roster request');assert(await retry.isDisabled());release()
      await p.waitForFunction(()=>[...document.querySelectorAll('main.flex-1 button')].some(b=>b.textContent.trim()==='重试'&&!b.disabled))
      assert(await warn.isVisible());await retry.click()
      await root.getByText('Roster Beta',{exact:true}).waitFor();assert.deepEqual(await names(),['Roster Beta'])
      assert.equal(await search.inputValue(),'Beta');assert.match(await select.innerText(),/未提交/);exp.push(rp,rp)
     }else if(scenario==='no-submissions'){
      await retry.click();await root.getByText('Roster Beta',{exact:true}).waitFor();assert.deepEqual(await names(),['Roster Alpha','Roster Beta']);exp.push(rp)
     }else{
      hold=true;await retry.click();await deadline(blocked,'held roster request')
      if(scenario==='unmount'){
       await root.getByText('作业管理',{exact:true}).first().click();await p.waitForURL('**/teacher/assignments');await warn.waitFor({state:'detached'});await root.getByRole('button',{name:'创建作业',exact:true}).first().waitFor()
       const resp=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/courses/22/students')
       release();await(await resp).finished();await p.waitForFunction(()=>window.rosterEnds===2);assert.equal(await warn.count(),0);exp.push(rp)
      }else{
       // Only this control locally stubs the already-existing reminder response, to drive a newer full refresh through the actual UI.
       await root.getByRole('button',{name:'提醒未提交'}).click()
       await root.getByText('Roster Beta',{exact:true}).waitFor()
       const resp=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/courses/22/students')
       release();await(await resp).finished();await p.waitForFunction(()=>window.rosterEnds===3)
       await p.waitForFunction(()=>{if(!window.rosterPaints){window.rosterPaints=1;requestAnimationFrame(()=>requestAnimationFrame(()=>window.rosterPaints=2))}return window.rosterPaints===2},null,{polling:25,timeout:45000})
       assert.deepEqual(await names(),['Roster Alpha','Roster Beta']);exp.push(rp,sub,stat,rp,gp);expPosts=['POST '+base+'/remind-unsubmitted']
      }
     }
     assert.equal(await warn.count(),0)
    }
   }
   assert.deepEqual([...calls].sort(),exp.sort(),scenario)
   assert.deepEqual(posts,expPosts);assert.deepEqual(errors,[]);assert.deepEqual(outside,[])
   console.log('PASS',mode,scenario,'target GETs',calls.length,'isolated roster GETs',rosterN,'intercepted reminder POSTs',posts.length)
  }finally{if(release)release();await p.close()}
 }}finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
