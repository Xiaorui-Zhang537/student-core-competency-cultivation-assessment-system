// Only loopback, synthetic read responses and the real production help page.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode,scope]=process.argv.slice(2), after=mode==='after',dist=path.resolve(bundle)
assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:49416'
const ticket=id=>({id,title:'Fixture ticket '+id,status:'open',channel:'support',ticketType:'technical',priority:'medium',createdAt:'2026-06-01T10:00:00'})
const response=id=>({ticket:ticket(id),messages:[{id:id*10,senderSide:'user',content:'Discussion '+id}]})
const hold=()=>{let release;const result=new Promise(r=>release=r);return {release,result}}
async function run(browser,name,role){
 const page=await browser.newPage({viewport:{width:1350,height:920},reducedMotion:'reduce',serviceWorkers:'block'})
 page.setDefaultTimeout(45000);page.setDefaultNavigationTimeout(120000)
 const base='/'+role.toLowerCase()+'/help',lists=[],details=[],writes=[],errors=[],out=[],waiting=hold(),old=hold()
 const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 const nav=q=>page.evaluate(q=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(q),base+q)
 const discussion=id=>page.getByText('Discussion '+id,{exact:true})
 await page.addInitScript(role=>{if(role!=='GUEST')localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}};window.seen=[];const open=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,url,...rest){const p=new URL(url,location.href).pathname;if(p.includes('/help/tickets')){const x={p,done:false};window.seen.push(x);this.addEventListener('loadend',()=>x.done=true,{once:true})}return open.call(this,m,url,...rest)}},role)
 page.on('pageerror',e=>errors.push(e.message));await page.routeWebSocket('**/*',ws=>ws.close())
 await page.route('**/*',async rt=>{
  const req=rt.request(),u=new URL(req.url()),p=u.pathname
  if(u.origin!==origin){out.push(u.origin);return rt.abort()}
  if(name==='reply-switch' && req.method()==='POST' && p==='/api/help/tickets/31/reply'){
   writes.push(['POST',p,req.postDataJSON()]);await old.result
   return rt.fulfill({json:{code:200,data:response(31)}})
  }
  if(req.method()!=='GET'){writes.push(req.method()+' '+p);return rt.abort()}
  if(!p.startsWith('/api/')){const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html');return file.startsWith(dist+path.sep)?rt.fulfill({path:file}):rt.abort()}
  const ok=data=>rt.fulfill({json:{code:200,data}})
  if(p==='/api/users/profile')return ok({role,id:73,username:'Fixture'})
  if(p==='/api/help/tickets'){
   lists.push(p)
   if(name==='slow'||name==='failed')await waiting.result
   if(page.isClosed())return
   return name==='failed'?rt.fulfill({status:503,json:{code:503,message:'Fixture list offline'}}):ok([ticket(31),ticket(32)])
  }
  if(p.startsWith('/api/help/tickets/')){
   const id=Number(p.split('/').at(-1));details.push(id)
   if((id===31&&['switch','manual','revisit'].includes(name))||(id===32&&name==='pending'))await old.result
   if(page.isClosed())return
   if((name==='retry'&&id===31&&details.length===1)||(name==='selection failure'&&id===32&&details.length===2))return rt.fulfill({status:503,json:{code:503,message:'Fixture detail offline'}})
   return ok(response(id))
  }
  return ok(p.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(p)?0:[])
 })
 try{
  if(name==='guest'){
   await page.goto(origin+'/help?ticketId=31',{waitUntil:'domcontentloaded'})
   await page.waitForURL('**/auth/login**');await frame()
   assert.deepEqual([lists,details,writes,errors],[[],[],[],[]]);console.log('PASS guest redirect no ticket requests');return
  }
  const url=['regular','pending','selection failure'].includes(name)?'?section=support':['switch','manual','retry','revisit','reply-switch'].includes(name)?'?section=support&ticketId=31':'?ticketId=31'
  await page.goto(origin+base+url,{waitUntil:'domcontentloaded'});await page.locator('#support').waitFor();await frame()
  await page.waitForFunction(()=>window.seen.some(x=>x.p==='/api/help/tickets'))
  if(name==='slow'||name==='failed'){
   if(after)await discussion(31).waitFor()
   else{assert.deepEqual(details,[]);assert.equal(await discussion(31).count(),0)}
   waiting.release();await page.waitForFunction(()=>window.seen.filter(x=>x.p==='/api/help/tickets').every(x=>x.done));await frame()
   if(after||name==='slow')await discussion(31).waitFor();else assert.equal(await discussion(31).count(),0)
  }else if(name==='selection failure'){
   const buttons=page.getByRole('button',{name:'Open',exact:true}), input=page.getByPlaceholder('Add more details or reply to the admin')
   await buttons.first().click();await discussion(31).waitFor()
   await buttons.nth(1).click();await page.waitForFunction(()=>window.seen.some(x=>x.p.endsWith('/tickets/32')&&x.done));await frame()
   assert.equal(await discussion(31).count(),after?0:1)
   assert.equal(await input.count(),after?0:1)
   assert.equal(await discussion(32).count(),0)
   await buttons.nth(1).click();await discussion(32).waitFor();assert.equal(await input.count(),1)
  }else if(name==='pending'){
   const buttons=page.getByRole('button',{name:'Open',exact:true}),input=page.getByPlaceholder('Add more details or reply to the admin')
   await buttons.first().click();await discussion(31).waitFor()
   await buttons.nth(1).click();await page.waitForFunction(()=>window.seen.some(x=>x.p.endsWith('/tickets/32')));await frame()
   assert.equal(await discussion(31).count(),after?0:1);assert.equal(await input.count(),after?0:1);assert.equal(await buttons.count(),2)
   old.release();await discussion(32).waitFor();await page.getByRole('button',{name:'Refresh',exact:true}).click()
   await page.waitForFunction(()=>window.seen.filter(x=>x.p.endsWith('/tickets/32')&&x.done).length===2);await discussion(32).waitFor()
  }else if(name==='regular'){
   await page.getByRole('button',{name:'Open',exact:true}).first().click()
   await discussion(31).waitFor()
  }else if(name==='manual'||name==='revisit'){
   await page.waitForFunction(()=>window.seen.some(x=>x.p.endsWith('/tickets/31')))
   if(name==='manual')await page.getByRole('button',{name:'Open',exact:true}).nth(1).click()
   else{
    await page.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/student/courses'))
    await page.waitForURL('**/student/courses');await frame();await nav('?section=support&ticketId=32')
   }
   await discussion(32).waitFor();old.release()
   await page.waitForFunction(()=>window.seen.filter(x=>x.p.endsWith('/tickets/31')).every(x=>x.done));await frame()
   await discussion(after?32:31).waitFor()
  }else if(name==='reply-switch'){
   await discussion(31).waitFor()
   const input=page.getByPlaceholder('Add more details or reply to the admin')
   await input.fill('Fixture A reply');const send=page.getByRole('button',{name:'Send reply'});assert(await send.isEnabled());await send.evaluate(b=>b.click())
   await page.waitForFunction(()=>window.seen.some(x=>x.p.endsWith('/tickets/31/reply')))
   await page.getByRole('button',{name:'Open',exact:true}).nth(1).click();await discussion(32).waitFor();await input.fill('Fixture B draft')
   old.release();await page.waitForFunction(()=>window.seen.filter(x=>x.p.endsWith('/tickets/31/reply')).every(x=>x.done));await frame()
   await discussion(after?32:31).waitFor();assert.equal(await input.inputValue(),after?'Fixture B draft':'')
   assert.deepEqual(writes,[['POST','/api/help/tickets/31/reply',{content:'Fixture A reply'}]])
  }else if(name==='retry'){
   await page.waitForFunction(()=>window.seen.some(x=>x.p.endsWith('/tickets/31')&&x.done));await frame()
   assert.equal(await discussion(31).count(),0);assert.equal(await page.getByPlaceholder('Add more details or reply to the admin').count(),0)
   await page.getByRole('button',{name:'Open',exact:true}).first().click();await discussion(31).waitFor()
  }else if(name==='switch'){
   await page.waitForFunction(()=>window.seen.some(x=>x.p.endsWith('/tickets/31')))
   await nav('?section=support&ticketId=32');await discussion(32).waitFor()
   old.release();await page.waitForFunction(()=>window.seen.filter(x=>x.p.endsWith('/tickets/31')).every(x=>x.done));await frame()
   await discussion(after?32:31).waitFor()
  }
  if(after){assert.equal(lists.length,['switch','revisit','reply-switch'].includes(name)?2:1);assert.deepEqual(details,['switch','manual','revisit','reply-switch'].includes(name)?[31,32]:name==='retry'?[31,31]:['pending','selection failure'].includes(name)?[31,32,32]:[31])}
  else{if(['regular','pending','selection failure'].includes(name))assert.equal(lists.length,1);else assert(lists.length>=2)}
  if(name!=='reply-switch')assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(out,[])
  console.log(JSON.stringify({mode,name,role,lists:lists.length,details,writes,errors}))
 }finally{waiting.release();old.release();await page.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});try{for(const [n,r] of [['slow','STUDENT'],['failed','TEACHER'],['switch','STUDENT'],['regular','TEACHER'],['retry','TEACHER'],['manual','ADMIN'],['revisit','STUDENT'],['reply-switch','TEACHER'],['pending','STUDENT'],['guest','GUEST'],['selection failure','STUDENT']]){if(scope==='--smoke'&&!['slow','failed','switch','pending'].includes(n))continue;if(!process.env.CASES||new RegExp(process.env.CASES).test(n))await run(b,n,r)}}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
