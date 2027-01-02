// Ordinary admin teacher detail route; synthetic GETs only, no actual chat/audit action.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after'
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39897'
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const detail=(id=42)=>({teacher:{id,username:'Teacher '+id,email:'teacher'+id+'@example.invalid',role:'teacher'},courses:3,assignments:5,activeEnrollments:7})
async function run(browser,scenario){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:900}})
 const seen=gate(),release=gate(),done=gate(),reads=[],errors=[],writes=[]
 let attempt=0
 try{
  p.setDefaultTimeout(15000)
  await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(req.method()!=='GET'){writes.push(req.method()+k);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:14,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/users'){
    const size=u.searchParams.get('size')
    return ok({items:size==='1'?[]:[{id:43,username:'Fixture list teacher',role:'teacher',status:'active'}],total:1,totalPages:1})
   }
   if(k==='/api/admin/people/teachers/43'){reads.push('43');return ok(detail(43))}
   if(k==='/api/admin/people/teachers/42'||k==='/api/admin/people/teachers/0042'){
    reads.push(k.split('/').pop());attempt++
    if(attempt===1){
     if(['normal','leave'].includes(scenario)){seen.resolve();await release.promise;await ok(detail());done.resolve();return}
     if(scenario==='null')return ok(null)
     if(scenario==='wrong')return ok(detail(99))
     if(scenario==='invalid')return ok({...detail(),assignments:-1})
     if(scenario==='missing')return ok({...detail(),activeEnrollments:null})
     if(scenario==='error')return r.fulfill({status:503,json:{message:'synthetic teacher unavailable'}})
     if(scenario==='zero')return ok({...detail('42'),courses:'0',assignments:0,activeEnrollments:'0'})
     if(scenario==='leading')return ok(detail(42))
    }
    return ok(detail())
   }
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),chat=main.getByRole('button',{name:'聊天',exact:true}),audit=main.getByRole('button',{name:'AI/口语审计',exact:true}),alert=main.getByRole('alert')
  const stats=()=>main.locator('.glass-interactive .text-3xl').allTextContents().then(v=>v.map(x=>x.trim()))
  const wait=async f=>{for(let i=0;i<400;i++){if(await f())return;await p.waitForTimeout(25)}throw Error('not settled '+scenario)}
  const ready=async id=>{await main.getByText('teacher'+id+'@example.invalid',{exact:true}).waitFor();await wait(async()=>JSON.stringify(await stats())===JSON.stringify(scenario==='zero'?['0','0','0']:['3','5','7']));assert.equal(await chat.isEnabled(),true);assert.equal(await audit.isEnabled(),true)}
  const actions=async enabled=>{await chat.waitFor();assert.equal(await chat.isEnabled(),enabled);assert.equal(await audit.isEnabled(),enabled)}
  await p.goto(origin+'/admin/teachers/'+(scenario==='leading'?'0042':'42'),{waitUntil:'domcontentloaded'})
  if(['normal','leave'].includes(scenario)){
   await seen.promise;await actions(!after)
   if(scenario==='leave'){
    await main.getByRole('button',{name:'返回',exact:true}).click();await p.waitForURL(u=>u.pathname==='/admin/people')
    const row=main.getByRole('row').filter({hasText:'Fixture list teacher'});await row.waitFor()
    await row.locator('td').last().getByRole('button').click()
    await p.getByRole('button',{name:'查看',exact:true}).click()
    await p.waitForURL(u=>u.pathname==='/admin/teachers/43');await ready(43)
    release.resolve();await done.promise;await p.waitForLoadState('networkidle')
    assert.equal(await main.getByText('teacher42@example.invalid',{exact:true}).count(),0);await ready(43)
    assert.deepEqual(reads,['42','43'])
   }else{release.resolve();await done.promise;await ready(42);assert.deepEqual(reads,['42'])}
  }else if(['zero','leading'].includes(scenario)){
   await ready(42);assert.equal(reads.length,1)
  }else{
   const fail=scenario==='error'
   if(after||fail){
    await alert.waitFor();await actions(!after)
    assert.deepEqual(await stats(),[])
    await alert.getByRole('button',{name:'重试',exact:true}).click()
    await ready(42);await alert.waitFor({state:'detached'});assert.deepEqual(reads,['42','42'])
   }else{
    await wait(async()=>(await stats()).length===3)
    await actions(true);assert.equal(await alert.count(),0);assert.deepEqual(reads,['42'])
    if(scenario==='null')assert.deepEqual(await stats(),['0','0','0'])
    if(scenario==='wrong')await main.getByText('teacher99@example.invalid',{exact:true}).waitFor()
    if(scenario==='invalid')assert((await stats()).includes('-1'))
    if(scenario==='missing')assert.equal((await stats())[2],'0')
   }
  }
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
  console.log('PASS',mode,scenario,JSON.stringify({reads,nonGET:writes.length}))
 }finally{release.resolve();await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const s of ['normal','zero','leading','null','wrong','invalid','missing','error','leave'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
