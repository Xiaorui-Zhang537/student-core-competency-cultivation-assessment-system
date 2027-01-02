// Compiled pages only; all network is replaced by local synthetic fixtures.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [directory,mode,...requested]=process.argv.slice(2), after=mode==='after',dist=path.resolve(directory),origin='http://127.0.0.1:39831'
assert(['before','after'].includes(mode))
const cases=['date-probe','dismiss','reopen','confirm','clear','blank','invalid','editor-cancel','course-date','quick-date','time','time-only','nonstep','confirm-blank']
const tick=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
async function run(b,name){
 const ctx=await b.newContext({timezoneId:process.env.PROBE_TZ||'Asia/Hong_Kong',locale:'en-US',serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:960}}),p=await ctx.newPage()
 const errors=[],writes=[],reads=[],original=name==='nonstep'?'2099-05-11 12:17:00':'2099-05-11 12:15:00',expected='2099-05-17 12:15:00'
 const row={id:'11',courseId:'51',title:'Fixture assignment',description:'Fixture',status:'draft',assignmentType:'normal',dueDate:['blank','confirm-blank'].includes(name)?'':name==='invalid'?'not-a-date':original}
 const course={id:51,title:'Fixture course',teacherId:12,status:'draft',startDate:'2099-05-11',endDate:'2099-06-12'}
 try{
  p.setDefaultTimeout(9000)
  await p.addInitScript(()=>{for(const [k,v] of Object.entries({token:'fixture-only',locale:'en-US',backgroundLight:'none',backgroundDark:'none'}))localStorage.setItem(k,v); window.EventSource=class{close(){}addEventListener(){}}})
  await p.routeWebSocket('**/*',w=>w.close());p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',r=>{const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(u.origin!==origin){if(req.method()!=='GET')errors.push('external write');return r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}}),pack=items=>({items,page:1,size:10,total:items.length,totalPages:1})
   if(req.method()!=='GET'){if(name==='date-probe'&&req.method()==='PUT'&&k==='/api/courses/51'){const body=req.postDataJSON();writes.push(body);Object.assign(course,body);return ok(course)}if(req.method()!=='PUT'||k!=='/api/assignments/11'){errors.push('unexpected '+req.method()+' '+k);return r.abort()}const body=req.postDataJSON();writes.push(body);Object.assign(row,body);return ok(row)}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   reads.push(k)
   return ok(k==='/api/users/profile'?{id:12,role:'TEACHER',username:'Fixture Teacher'}:k==='/api/courses'?pack([course]):k==='/api/courses/51'?course:k==='/api/assignments'?pack([row]):/unread.*count/i.test(k)?0:[])
  })
  const isCourse=['course-date','date-probe'].includes(name),main=p.locator('main'),form=p.locator(isCourse?'#courseForm':'#assignmentForm'),sel=form.locator('button[id^=gdtp]').first(),submit=p.locator('button[form="assignmentForm"]'),panel=p.locator('body > div.popover-glass'),cal=day=>panel.locator('button.day-btn').filter({hasText:new RegExp('^'+day+'$')}),outside=async()=>{await p.mouse.click(3,3);await panel.waitFor({state:'hidden'})}
  await p.goto(origin+'/teacher/'+(isCourse?'courses':'assignments'),{waitUntil:'domcontentloaded'})
  await main.getByRole('heading',{name:isCourse?'Fixture course':'Fixture assignment',exact:true}).waitFor()
  const edit=async()=>{await main.getByRole('button',{name:'Edit',exact:true}).first().click();await sel.waitFor()}
  await edit()
  const initial=await sel.innerText(),str=async(s)=>p.evaluate(arg=>new Date(arg).toLocaleString(),s.replace(' ','T'))
  const writeAndRead=async(exp)=>{const n=reads.filter(k=>k==='/api/assignments').length;await submit.click();await form.waitFor({state:'hidden'});await main.getByRole('heading',{name:'Fixture assignment',exact:true}).waitFor();assert.equal(writes.length,1);assert.equal(writes[0].dueDate,exp);assert.ok(reads.filter(k=>k==='/api/assignments').length>n);await edit();assert.equal(await sel.innerText(),await str(exp))}
  let beforeDismiss='',afterDismiss=''
  if(name==='date-probe'){const west=process.env.PROBE_TZ==='America/Los_Angeles';assert.equal(initial,await p.evaluate(day=>new Date(2099,4,day).toLocaleDateString(),west?10:11));await sel.click();assert.deepEqual(await panel.locator('button[class~="bg-white/15"]').allInnerTexts(),[west?'10':'11']);await cal(17).click();await panel.waitFor({state:'hidden'});afterDismiss=await sel.innerText();assert.equal(afterDismiss,await p.evaluate(day=>new Date(2099,4,day).toLocaleDateString(),west?16:17));await p.locator('button[form="courseForm"]').click();await form.waitFor({state:'hidden'});assert.equal(writes.length,1);assert.equal(writes[0].startDate,'2099-05-17');await main.getByRole('heading',{name:'Fixture course',exact:true}).waitFor();await edit();assert.equal(await sel.innerText(),afterDismiss);console.log('RECEIPT',process.env.PROBE_TZ,writes[0].startDate,await sel.innerText())}
  else if(isCourse){await sel.click();await cal(17).click();await panel.waitFor({state:'hidden'});assert.equal(await sel.innerText(),await p.evaluate(()=>new Date(2099,4,17).toLocaleDateString()));assert.equal(writes.length,0)}
  else if(name==='confirm-blank'){await sel.click();await panel.locator('button.btn-confirm').click();assert.equal(await sel.innerText(),initial);await submit.click();await tick(p);assert.ok(await form.isVisible());assert.equal(writes.length,0)}
  else if(name==='time-only'||name==='nonstep'){await sel.click();const select=(i,v)=>panel.locator('.ui-pill--select').nth(i).click().then(()=>p.locator('.ui-popover-menu').getByRole('button',{name:v,exact:true}).click());await select(0,name==='nonstep'?'12':'13');await select(1,name==='nonstep'?'15':'40');const exp=name==='nonstep'?original:'2099-05-11 13:40:00';assert.equal(await sel.innerText(),await str(exp));await panel.locator('button.btn-confirm').click();await writeAndRead(exp)}
  else if(name==='blank'||name==='invalid'){await sel.click();await panel.locator('.day-btn').nth(12).click();beforeDismiss=await sel.innerText();assert.notEqual(beforeDismiss,initial);await outside();afterDismiss=await sel.innerText();assert.equal(afterDismiss,after?initial:beforeDismiss);await submit.click();await tick(p);assert.ok(await form.isVisible());assert.equal(writes.length,0)}
  else if(name==='quick-date'){await form.getByRole('button',{name:'+7 days',exact:true}).click();const changed=await sel.innerText();assert.notEqual(changed,initial);await sel.click();const picked=await panel.locator('button[class~="bg-white/15"]').allInnerTexts();if(after)assert.equal(picked.length,1);await outside();assert.equal(await sel.innerText(),changed);assert.equal(writes.length,0)}
  else {assert.equal(initial,await str(original));await sel.click();await cal(17).click();beforeDismiss=await sel.innerText();assert.equal(beforeDismiss,await str(expected));assert.equal(writes.length,0)
   if(name==='confirm'){await panel.locator('button.btn-confirm').click();assert.equal(await sel.innerText(),await str(expected));await writeAndRead(expected)}
   else if(name==='clear'){await panel.getByRole('button',{name:/clear/i}).click();await panel.waitFor({state:'hidden'});assert.notEqual(await sel.innerText(),initial);assert.notEqual(await sel.innerText(),beforeDismiss);await submit.click();await tick(p);assert.ok(await form.isVisible());assert.equal(writes.length,0)}
   else if(name==='time'){const hour=panel.locator('.ui-pill--select').nth(0);await hour.click();await p.locator('.ui-popover-menu').getByRole('button',{name:'14',exact:true}).click();assert.equal(await sel.innerText(),await str('2099-05-17 14:15:00'));await outside();assert.equal(await sel.innerText(),after?initial:await str('2099-05-17 14:15:00'));await sel.click();assert.equal(await hour.innerText(),after?'12':'14');await panel.locator('button.btn-confirm').click();await writeAndRead(after?original:'2099-05-17 14:15:00')}
   else{await p.keyboard.press('Escape');assert.ok(await panel.isVisible(),'Escape did not dismiss this control before; must not commit');assert.equal(writes.length,0);await outside();afterDismiss=await sel.innerText();assert.equal(afterDismiss,after?initial:beforeDismiss)
    if(name==='dismiss')await writeAndRead(original)
    if(name==='reopen'){await sel.click();assert.deepEqual(await panel.locator('button[class~="bg-white/15"]').allInnerTexts(),[after?'11':'17']);await panel.locator('button.btn-confirm').click();await writeAndRead(after?original:expected)}
    if(name==='editor-cancel'){await p.locator('.modal-footer-glass').getByRole('button',{name:'Cancel',exact:true}).click();await form.waitFor({state:'hidden'});assert.equal(writes.length,0);await edit();assert.equal(await sel.innerText(),initial)}
   }
  }
  assert.deepEqual(errors,[]);console.log('PASS',mode,name,JSON.stringify({initial,beforeDismiss,afterDismiss,writes:writes.map(x=>x.dueDate)}))
 }finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const c of requested.length?requested:cases){assert(cases.includes(c));await run(b,c)}}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
