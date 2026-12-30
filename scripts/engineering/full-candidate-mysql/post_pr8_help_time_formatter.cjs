// Counts native ICU formatter construction on normal Help views; all data is synthetic and requests are loopback-only.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const [bundle,mode]=process.argv.slice(2),after=mode==='after',dist=path.resolve(bundle),origin='http://127.0.0.1:49008'
assert(['before','after'].includes(mode))
const dates=Array.from({length:32},(_,i)=>new Date(Date.UTC(2026,11,i%28+1,i%24,(i*3)%60)).toISOString()).concat(['fixture-unknown',null])
const rows=dates.map((d,i)=>({id:i+1,title:'UTC Fixture '+(i+1),slug:'fixture-'+(i+1),categoryId:9,contentMd:'Synthetic article',...(d?(i%2?{updatedAt:d}:{createdAt:d}):{})}))
const switches={'en-US':'English','zh-CN':'中文（简体）'}
async function run(browser,zone,role,initial){
 const p=await browser.newPage({timezoneId:zone,viewport:{width:1440,height:960},reducedMotion:'reduce',serviceWorkers:'block'})
 p.setDefaultTimeout(45000);p.setDefaultNavigationTimeout(120000)
 const calls=[],writes=[],faults=[],blocked=[]
 try{
  await p.addInitScript(locale=>{
   localStorage.setItem('token','fixture-only');localStorage.setItem('locale',locale)
   window.EventSource=class{addEventListener(){}close(){}}
   const Raw=Intl.DateTimeFormat;window.formatWork=[]
   window.fixtureTime=(s,locale)=>{
    if(!s)return locale==='zh-CN'?'暂无':'N/A'
    const d=new Date(s);if(Number.isNaN(d.getTime()))return s
    return new Raw(locale,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:locale!=='zh-CN'}).format(d)
   }
   Intl.DateTimeFormat=new Proxy(Raw,{construct(ctor,args){
    const o=args[1]
    if(o&&Object.keys(o).length===6&&o.year==='numeric'&&o.month==='2-digit'&&o.day==='2-digit'&&o.hour==='2-digit'&&o.minute==='2-digit'&&typeof o.hour12==='boolean')window.formatWork.push(args[0])
    return Reflect.construct(ctor,args)
   }})
  },initial)
  p.on('pageerror',e=>faults.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',async rt=>{
   const req=rt.request(),u=new URL(req.url()),k=u.pathname
   if(u.origin!==origin){blocked.push(u.origin);return rt.abort()}
   if(req.method()!=='GET'){writes.push(req.method()+' '+k);return rt.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?rt.fulfill({path:f}):rt.abort()}
   const ok=data=>rt.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:44,role,username:'Fixture'})
   if(k.startsWith('/api/help/'))calls.push(k)
   if(k==='/api/help/categories')return ok([{id:9,name:'Category'}])
   if(k==='/api/help/articles')return ok(rows)
   if(k==='/api/help/articles/fixture-1'){assert.equal(u.searchParams.get('inc'),'true');return ok(rows[0])}
   return ok(k.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(k)?0:[])
  })
  const cards=p.locator('#articles h3'),detail=p.locator('#articleDetail')
  const verify=async locale=>{
   await cards.nth(rows.length-1).waitFor()
   const expected=await p.evaluate(({dates,locale})=>dates.map(d=>window.fixtureTime(d,locale)),{dates,locale})
   await p.waitForFunction(expect=>{const dates=[...document.querySelectorAll('#articles h3')].map(h=>h.previousElementSibling.querySelector('span.text-xs.text-subtle')?.textContent?.trim());return JSON.stringify(dates)===JSON.stringify(expect)},expected)
   assert.deepEqual(await cards.allTextContents(),rows.map(r=>r.title))
   return p.evaluate(()=>[...window.formatWork])
  }
  await p.goto(origin+'/'+role.toLowerCase()+'/help',{waitUntil:'domcontentloaded'})
  const first=await verify(initial)
  const next=initial==='zh-CN'?'en-US':'zh-CN'
  const languageButton=p.getByRole('button',{name:initial==='zh-CN'?'中文':'EN',exact:true})
  const press=async locator=>{await locator.waitFor({state:'visible'});await locator.evaluate(el=>el.click())}
  await press(languageButton.first());await press(p.getByRole('button',{name:switches[next],exact:true}))
  const switched=await verify(next)
  await press(cards.first());await detail.getByRole('heading',{name:rows[0].title,exact:true}).waitFor()
  const stamp=await p.evaluate(({s,l})=>window.fixtureTime(s,l),{s:dates[0],l:next})
  await detail.getByText(stamp,{exact:true}).waitFor();await press(detail.getByRole('button').first())
  const back=await verify(next)
  const firstN=first.filter(l=>l===initial).length,nextN=switched.filter(l=>l===next).length,lastN=back.filter(l=>l===next).length
  if(after){assert.equal(firstN,1);assert.equal(nextN,1);assert.equal(lastN,1)}else{assert.ok(firstN>=32);assert.ok(nextN>=32);assert.ok(lastN>=nextN+33)}
  assert.equal(calls.filter(k=>k==='/api/help/articles').length,1);assert.equal(calls.filter(k=>k==='/api/help/articles/fixture-1').length,1)
  assert.equal(calls.filter(k=>k==='/api/help/categories').length,1)
  assert.deepEqual(blocked,[]);assert.deepEqual(writes,[]);assert.deepEqual(faults,[])
  console.log(JSON.stringify({mode,zone,role,initial,rows:rows.length,firstN,nextN,lastN,helpGETs:calls.length,foreign:0,writes:0,uncaught:0}))
 }finally{await p.close()}
}
;(async()=>{
 const exe=process.env.CHROMIUM_EXECUTABLE,binary=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,args:binary?.args,executablePath:exe||await binary.executablePath()})
 try{for(const [zone,role,lang] of [['Asia/Hong_Kong','STUDENT','en-US'],['America/New_York','TEACHER','zh-CN']])await run(b,zone,role,lang)}
 finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
