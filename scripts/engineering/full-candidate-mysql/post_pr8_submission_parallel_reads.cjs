// Synthetic GETs from an ordinary signed-in teacher page. Nothing leaves loopback.
'use strict'
const assert = require('node:assert/strict'), path = require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]), side=process.argv[3], after=side==='after'
assert(['before','after'].includes(side))
const origin='http://127.0.0.1:39870', meta='/api/assignments/731', groups=['/api/courses/22/students','/api/courses/23/students']
const sub=meta+'/submissions',stat=meta+'/submission-stats',gr='/api/grades/assignment/731/page', names=[meta,sub,stat,gr,...groups]
const counts=(list)=>Object.fromEntries(names.map(n=>[n,list.filter(k=>k===n).length]))
const success=(r,data)=>r.fulfill({json:{code:200,data}}),fail=r=>r.fulfill({status:503,json:{message:'Fixture temporarily unavailable'}})
async function main(){
 const exe=process.env.CHROMIUM_EXECUTABLE, bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({executablePath:exe||await bin.executablePath(),headless:true,args:bin?bin.args:['--no-sandbox','--disable-dev-shm-usage']})
 const modes=['normal','no-course','metadata-retry','early-primary-failure','roster-retry','away']
 try { for(const mode of modes){
  const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1300,height:850}})
  const calls=[],errors=[],outside=[],writes=[]
  const root=p.locator('main.flex-1')
  p.setDefaultTimeout(20000)
  const until=async(fn,why)=>{for(let i=0;i<450;i++){if(await fn())return;await p.waitForTimeout(25)}throw Error(mode+' '+why)}
  const frames=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  let release;const hold=new Promise(r=>release=r)
  let metaReplies=0, subReplies=0
  const heldOrder=()=>counts(calls)
  const remind=root.getByRole('button',{name:'提醒未提交'}), retry=root.getByRole('button',{name:'重试',exact:true})
  const rows=()=>root.locator('div.pr-40 .font-medium').allTextContents()
  p.on('pageerror',e=>errors.push(e.message))
  try{
   await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.EventSource=class{addEventListener(){}close(){}};window.fixtureErrors=[];window.addEventListener('unhandledrejection',e=>window.fixtureErrors.push(String(e.reason?.message||e.reason)))})
   await p.routeWebSocket('**/*',ws=>ws.close())
   await p.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url()),k=u.pathname
    if(u.origin!==origin){outside.push(u.origin);return r.abort()}
    if(req.method()!=='GET'){writes.push(k);return r.abort()}
    if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()}
    if(k==='/api/users/profile')return success(r,{id:12,role:'TEACHER',username:'FixtureTeacher'})
    if(['/api/courses','/api/assignments'].includes(k))return success(r,{items:[],page:1,size:10,total:0,totalPages:1})
    if(!names.includes(k))return success(r,/unread.*count/i.test(k)?0:[])
    calls.push(k)
    if(k===meta){
     const n=calls.filter(x=>x===meta).length
     if(n===1) await hold
     const res=n===1&&['metadata-retry','early-primary-failure'].includes(mode)?await fail(r):await success(r,{id:731,...(mode==='no-course'?{}:{courseId:n===1?22:23}),dueDate:'2099-01-01'})
     metaReplies++
     return res
    }
    if(k===sub){let n=calls.filter(x=>x===sub).length
     const res=n===1&&mode==='early-primary-failure'?await fail(r):await success(r,{items:[{id:321,studentId:101,studentName:'Submitted Alpha',status:'submitted'}]});subReplies++;return res}
    if(k===stat)return success(r,{totalEnrolled:2,submittedCount:1,unsubmittedCount:1})
    if(k===gr)return success(r,{items:[]})
    if(groups.includes(k)){
     const n=calls.filter(x=>x===k).length
     if(mode==='roster-retry'&&n===1)return fail(r)
     return success(r,{items:[{id:101,username:'Roster Alpha'},{id:102,username:'Roster Beta'}]})
    }
   })
   await p.goto(origin+'/teacher/assignments/731/submissions',{waitUntil:'domcontentloaded'})
   await until(()=>heldOrder()[meta]===1,'metadata not held')
   if(after)await until(()=>[sub,stat,gr].every(n=>heldOrder()[n]===1)&&subReplies===1,'three independent reads did not start')
   await frames()
   for(const k of [sub,stat,gr])assert.equal(heldOrder()[k],+after)
   assert.equal(heldOrder()[groups[0]]+heldOrder()[groups[1]],0)
   await root.getByText('正在加载...', {exact:true}).waitFor()
   assert(await remind.isDisabled());assert.equal(await retry.count(),0)
   const before=heldOrder()
   if(mode==='away'){
    await root.getByText('作业管理',{exact:true}).first().click();await p.waitForURL('**/teacher/assignments')
    await root.getByRole('button',{name:'创建作业',exact:true}).first().waitFor()
    release();await until(()=>metaReplies===1,'old metadata completion');await frames()
    assert.deepEqual(heldOrder(),before);assert.equal(await rows().then(a=>a.length),0)
   }else{
    release();await until(()=>metaReplies===1,'metadata completed')
    if(mode==='no-course'){
     await root.getByText('Submitted Alpha',{exact:true}).waitFor()
     assert.equal(heldOrder()[groups[0]],0);assert(await remind.isEnabled())
    }else if(mode==='metadata-retry'||mode==='early-primary-failure'){
     await retry.waitFor();assert(await remind.isDisabled())
     if(mode==='metadata-retry')await root.getByText('Submitted Alpha',{exact:true}).waitFor()
     else assert.equal((await rows()).length,0)
     await retry.click();await root.getByText('Roster Beta',{exact:true}).waitFor()
     assert.deepEqual(await rows(),['Roster Alpha','Roster Beta']);assert(await remind.isEnabled())
     const c=heldOrder();assert.equal(c[meta],2);assert.equal(c[groups[0]],0);assert.equal(c[groups[1]],1)
     for(const k of [sub,stat,gr])assert.equal(c[k],mode==='early-primary-failure'?2:1)
    }else{
     if(mode==='roster-retry'){
      await retry.waitFor();await root.getByText('Submitted Alpha',{exact:true}).waitFor();await retry.click()
     }
     await root.getByText('Roster Beta',{exact:true}).waitFor();assert.deepEqual(await rows(),['Roster Alpha','Roster Beta'])
     assert.equal(heldOrder()[groups[0]],mode==='roster-retry'?2:1);assert(await remind.isEnabled())
    }
    if(!['metadata-retry','early-primary-failure'].includes(mode)){
      const c=heldOrder();for(const k of [meta,sub,stat,gr])assert.equal(c[k],1);assert.equal(c[groups[1]],0)
    }
   }
   assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.deepEqual(outside,[])
   assert.deepEqual(await p.evaluate(()=>window.fixtureErrors),[])
   console.log('PASS',side,mode,'metadata held:',before,'final:',heldOrder())
  }finally{release();await p.close()}
 }}finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
