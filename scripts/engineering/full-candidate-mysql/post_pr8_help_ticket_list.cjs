// Ordinary support page with synthetic, in-memory ticket responses; never touches a real ticket.
'use strict'
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),side=process.argv[3],after=side==='after'
assert(['before','after'].includes(side))
const origin='http://127.0.0.1:49361',base='/api/help/tickets',role='STUDENT'
const t=(id,title)=>({id,title,status:'open',channel:'support',ticketType:'technical',priority:'medium',createdAt:'2026-06-01T10:00:00'})
const a=t(31,'Original issue'),b=t(32,'Second issue'),created=t(33,'New issue'),changed=t(31,'Updated issue')
const stale=[t(31,'Stale version'),b], next=[b,changed], names=rows=>rows.map(x=>x.title)
async function run(){
 const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const browser=await chromium.launch({executablePath:exe||await bin.executablePath(),headless:true,args:bin?bin.args:['--no-sandbox','--disable-dev-shm-usage']})
 const cases=['refresh','empty','delete','reply','submit','failed-reply'],selected=process.argv[4]?process.argv[4].split(','):cases
 assert(selected.length&&selected.every(name=>cases.includes(name)))
 try{for(const mode of selected){
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1400,height:960},reducedMotion:'reduce'});p.setDefaultTimeout(22000)
  const errors=[],outs=[],writes=[];let release,old=new Promise(r=>release=r),lists=0
  const panel=p.locator('#support'), titles=panel.locator('div.rounded-2xl.p-4.transition div.font-medium.text-base-content')
  const eq=async expected=>{await p.waitForFunction(expected=>JSON.stringify([...document.querySelectorAll('#support div.rounded-2xl.p-4.transition div.font-medium.text-base-content')].map(e=>e.textContent.trim()))===JSON.stringify(expected),expected,{timeout:15000});assert.deepEqual((await titles.allTextContents()).map(x=>x.trim()),expected)}
  const settle=n=>p.waitForFunction(({url,n})=>window.trace.filter(x=>x.p===url&&x.m==='GET'&&x.done).length===n,{url:base,n})
  await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture-only');window.EventSource=class{addEventListener(){}close(){}};window.trace=[];const open=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,url,...rest){const p=new URL(url,location.href).pathname;if(p.startsWith('/api/help/tickets')){const t={m,p,done:false};window.trace.push(t);this.addEventListener('loadend',()=>t.done=true,{once:true})}return open.call(this,m,url,...rest)}})
  p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());await p.routeWebSocket('**/*',w=>w.close())
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname,m=r.request().method(),ok=data=>r.fulfill({json:{code:200,data}})
   if(u.origin!==origin){outs.push(u.origin);return r.abort()}
   if(m!=='GET'){
    const payload=r.request().postData()?r.request().postDataJSON():null;writes.push([m,k,payload])
    if(m==='DELETE'&&k===base+'/31'&&mode==='delete')return ok(null)
    if(m==='POST'&&k===base+'/31/reply'&&['reply','failed-reply'].includes(mode))return mode==='failed-reply'?r.fulfill({status:503,json:{code:503,message:'Synthetic failure'}}):ok({ticket:changed,messages:[]})
    if(m==='POST'&&k===base&&mode==='submit')return ok(created)
    return r.abort()
   }
   if(!k.startsWith('/api/')){const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return file.startsWith(dist+path.sep)?r.fulfill({path:file}):r.abort()}
   if(k==='/api/users/profile')return ok({role,id:73,username:'Fixture'})
   if(k===base){let n=++lists;if(n===2){await old;return ok(stale)}
    return ok(n===1?[a,b]:n>=4?[b]:mode==='empty'?[]:mode==='submit'?[created,a,b]:next)}
   if(k===base+'/31')return ok({ticket:a,messages:[{id:1,senderSide:'user',content:'Fixture discussion'}]})
   return ok(k.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(k)?0:[])
  })
  try{
   await p.goto(origin+'/student/help?section=support',{waitUntil:'domcontentloaded'});await eq(names([a,b]))
   const latest=panel.getByRole('button',{name:'Latest',exact:true})
   await latest.click();await p.waitForFunction(()=>window.trace.filter(x=>x.m==='GET'&&x.p==='/api/help/tickets').length===2)
   let winner
   if(mode==='delete'){await panel.getByRole('button',{name:'Delete',exact:true}).first().click();winner=[b];await eq(names(winner));assert.deepEqual(writes,[['DELETE',base+'/31',null]])}
   else if(mode==='reply'||mode==='failed-reply'){
    await panel.getByRole('button',{name:'Open',exact:true}).first().click();await panel.getByPlaceholder('Add more details or reply to the admin').fill('Fixture response')
    await panel.getByRole('button',{name:'Send reply'}).click()
    await p.waitForFunction(()=>window.trace.some(x=>x.p.endsWith('/reply')&&x.done))
    assert.deepEqual(writes,[['POST',base+'/31/reply',{content:'Fixture response'}]])
    winner=mode==='failed-reply'?[a,b]:next;await eq(names(winner))
   }else if(mode==='submit'){
    await panel.getByText('Select an issue type',{exact:true}).first().click();await p.locator('.ui-popover-menu').getByRole('button',{name:'Technical',exact:true}).click()
    await panel.getByPlaceholder('Briefly describe your issue').fill('New issue');await panel.getByPlaceholder('Describe the issue in detail...').fill('Fixture question')
    await panel.getByRole('button',{name:'Submit Ticket',exact:true}).click();winner=[created,a,b];await eq(names(winner))
    assert.deepEqual(writes,[['POST',base,{title:'New issue',content:'Fixture question',channel:'support',ticketType:'technical',priority:'medium'}]])
   }else{await latest.click();winner=mode==='empty'?[]:next;await eq(names(winner));assert.deepEqual(writes,[])}
   const n=['delete','failed-reply'].includes(mode)?2:3
   await settle(n-1);release();await settle(n);await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
   await eq(names(after&&mode!=='failed-reply'?winner:stale));assert.equal(lists,n)
   await latest.click();await settle(n+1);await eq(names(n===3?[b]:next))
   assert.equal(lists,n+1);assert.deepEqual(errors,[]);assert.deepEqual(outs,[])
   console.log('PASS',side,mode,'ordinary successful refresh, held-read ordering, writes',writes.length,'list GETs',lists)
  }finally{release();await p.close()}
 }}finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
