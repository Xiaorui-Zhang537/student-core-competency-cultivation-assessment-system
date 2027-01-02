// Real course edit UI, all requests replaced by synthetic loopback fixtures.
const A=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const [root,mode,...selected]=process.argv.slice(2),dist=path.resolve(root),after=mode==='after',origin='http://127.0.0.1:39833';A(['before','after'].includes(mode))
const cases={ordinary:'2099-05-11',leap:'2028-02-29','year-edge':'2027-01-01','invalid-leap':'2027-02-29','invalid-month':'2027-13-01',offset:'2099-05-11T02:30:00+08:00',localtime:'2099-05-11 15:17:00',legacy:'2099-5-7',empty:''}
async function run(b,tz,name){
 const ctx=await b.newContext({timezoneId:tz,locale:'en-US',viewport:{width:1440,height:960},serviceWorkers:'block',reducedMotion:'reduce'}),p=await ctx.newPage(),errors=[],writes=[]
 const original=cases[name],course={id:51,teacherId:12,title:'Civil date fixture',description:'Example',status:'draft',startDate:original,endDate:'2099-06-12'};let lists=0
 try{
  p.setDefaultTimeout(10000);await p.addInitScript(()=>{Object.entries({token:'fixture-only',locale:'en-US',backgroundLight:'none',backgroundDark:'none'}).forEach(([k,v])=>localStorage.setItem(k,v)); window.EventSource=class{close(){}addEventListener(){}}})
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',w=>w.close())
  await p.route('**/*',rt=>{const req=rt.request(),u=new URL(req.url()),k=u.pathname
   if(u.origin!==origin){if(req.method()!=='GET')errors.push('external write');return rt.abort()}
   const ok=data=>rt.fulfill({json:{code:200,data}})
   if(req.method()!=='GET'){if(req.method()!=='PUT'||k!=='/api/courses/51'){errors.push(req.method()+' '+k);return rt.abort()}const body=req.postDataJSON();writes.push(body);Object.assign(course,body);return ok(course)}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?rt.fulfill({path:f}):rt.abort()}
   if(k==='/api/courses'){lists++;return ok({items:[course],page:1,size:10,total:1,totalPages:1})}
   return ok(k==='/api/users/profile'?{id:12,role:'TEACHER',username:'Fixture Teacher'}:/unread.*count/i.test(k)?0:[])
  })
  const main=p.locator('main'),form=p.locator('#courseForm'),both=form.locator('button[id^=gdtp]'),start=both.nth(0),end=both.nth(1),panel=p.locator('body > div.popover-glass'),days=panel.locator('button.day-btn:not([class~="text-gray-400"])')
  const edit=async()=>{await main.getByRole('heading',{name:course.title,exact:true}).waitFor();await main.getByRole('button',{name:'Edit',exact:true}).first().click();await end.waitFor()}
  const civilText=s=>p.evaluate(raw=>{const [y,m,d]=raw.split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString()},s)
  const oldText=s=>p.evaluate(raw=>new Date(raw.includes(' ')?raw.replace(' ','T'):raw).toLocaleDateString(),s)
  await p.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'});await edit();const initial=await start.innerText(),endBefore=await end.innerText()
  const bare=/^\d{4}-\d{2}-\d{2}$/.test(original),invalid=name.startsWith('invalid'),placeholder=!original||(after&&invalid)
  if(placeholder)A.equal(initial,'Date');else A.equal(initial,after&&bare?await civilText(original):await oldText(original))
  await start.click()
  const active=panel.locator('button[class~="bg-white/15"]'),activeText=await active.allTextContents()
  const nativeDay=await p.evaluate(raw=>new Date(raw.includes(' ')?raw.replace(' ','T'):raw).getDate(),original)
  if(placeholder||!Number.isFinite(nativeDay))A.deepEqual(activeText,[])
  else A.deepEqual(activeText,[String(after&&bare?Number(original.slice(-2)):nativeDay)])
  const header=await panel.locator('.nav-btn').first().locator('..').locator('div').innerText()
  if(name==='year-edge'){A.equal(header,after||tz==='Asia/Hong_Kong'?'2027-01':'2026-12')}
  if(name==='leap'){A.equal(header,'2028-02');A.equal(await days.count(),29)}
  // Only valid civil-date scenarios change the date; invalid, offset and legacy inputs remain untouched.
  if(['ordinary','leap','year-edge'].includes(name)){
   if(name==='leap')await panel.locator('.nav-btn').last().click()
   const h=await panel.locator('.nav-btn').first().locator('..').locator('div').innerText()
   const pick=name==='leap'?1:17,expect=h+'-'+String(pick).padStart(2,'0')
   await days.filter({hasText:new RegExp('^'+pick+'$')}).click();await panel.waitFor({state:'hidden'})
   const label=await start.innerText();A.equal(label,after?await civilText(expect):await oldText(expect));A.equal(await end.innerText(),endBefore);A.deepEqual(writes,[])
   await p.locator('button[form="courseForm"]').click();await form.waitFor({state:'hidden'});await edit();A.equal(writes.length,1);A.equal(writes[0].startDate,expect);A.equal(writes[0].endDate,'2099-06-12');A.equal(await start.innerText(),label);A.equal(await end.innerText(),endBefore)
  }else if(invalid&&after){await p.mouse.click(3,3);await panel.waitFor({state:'hidden'});A.deepEqual(writes,[]);A.equal(await start.innerText(),'Date');await start.click();const h=await panel.locator('.nav-btn').first().locator('..').locator('div').innerText(),expected=h+'-15';await days.filter({hasText:/^15$/}).click();await p.locator('button[form="courseForm"]').click();await form.waitFor({state:'hidden'});await edit();A.equal(writes.length,1);A.equal(writes[0].startDate,expected);A.equal(await start.innerText(),await civilText(expected));A.equal(await end.innerText(),endBefore)}
  else{await p.mouse.click(3,3);await panel.waitFor({state:'hidden'});A.deepEqual(writes,[]);A.equal(await start.innerText(),initial)}
  A.deepEqual(errors,[]);console.log('PASS',mode,tz,name,JSON.stringify({initial,active:activeText,selection:writes[0]?.startDate,readback:await start.innerText(),lists}))
 }finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const tz of ['Asia/Hong_Kong','America/Los_Angeles'])for(const name of selected.length?selected:Object.keys(cases)){A(name in cases);await run(b,tz,name)}}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
