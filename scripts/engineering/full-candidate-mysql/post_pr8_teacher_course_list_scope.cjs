// Compiled SPA with controlled synthetic GETs only. No app state, router or store injection.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode]=process.argv.slice(2),dist=path.resolve(bundle),after=mode==='after',origin='http://127.0.0.1:39149';assert(['before','after'].includes(mode))
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
  page.setDefaultTimeout(12000);const reads=[],writes=[],crashes=[],delays=new Map(),pending=new Map(),hits={}
  await page.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');localStorage.setItem('backgroundLight','none');window.EventSource=class{addEventListener(){}close(){}}})
  page.on('pageerror',e=>crashes.push(e.message));await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',async r=>{
   const q=r.request(),u=new URL(q.url()),k=u.pathname
   if(q.method()!=='GET'){writes.push([q.method(),k]);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Fixture Teacher'})
   if(k!=='/api/courses')return ok(/unread.*count/i.test(k)?0:[])
   const params=Object.fromEntries(u.searchParams),key=params.size==='100'?'shared-dashboard':params.query||'initial';reads.push(params);hits[key]=(hits[key]||0)+1
   const fixture=delays.get(key),value=fixture?.value||'Fixture '+key+':'+hits[key]
   const response=(type='ok')=>type==='fail'?r.fulfill({status:503,json:{message:'fixture failure '+key}}):ok({items:type==='malformed'?{invalid:true}:type==='empty'?[]:[{id:71,title:value,teacherId:12,status:'published',category:'engineering'}],page:1,total:type==='empty'?0:1,size:10,totalPages:1})
   if(fixture?.hold){pending.set(key,response);return}
   return response(fixture?.type)
  })
  const search=page.locator('main input.search-field'),cards=page.locator('main h3').filter({hasText:/Fixture/}),spin=page.getByText('Loading courses...', {exact:true})
  const retry=page.getByRole('button',{name:'Retry',exact:true}),error=page.getByText('Could not load the course list',{exact:true})
  const card=async name=>{await page.getByRole('heading',{name,exact:true}).waitFor();assert.deepEqual(await cards.allTextContents(),[name])}
  const hold=async k=>{delays.set(k,{hold:true});await search.fill(k);for(let i=0;i<300&&!pending.has(k);i++)await page.waitForTimeout(20);assert(pending.has(k),'pending '+k)}
  const settle=async()=>{await page.waitForTimeout(120)}
  async function release(k,type){assert(pending.has(k));await pending.get(k)(type);pending.delete(k);await settle()}
  async function next(k){await search.fill(k);await card('Fixture '+k+':1')}
  const help=async()=>{await page.getByRole('button',{name:'Me',exact:true}).click();await page.locator('a[href="/teacher/help"]').click();await page.getByRole('heading',{name:'Find answers first then use the right path'}).waitFor()}
  await page.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'});await card('Fixture initial:1')
  await hold('old-success');await next('latest-success');await release('old-success');await card('Fixture '+(after?'latest-success':'old-success')+':1');assert.equal(await search.inputValue(),'latest-success')
  await hold('old-spinner');await hold('latest-spinner')
  const makeModal=page.getByRole('button',{name:'Create Course',exact:true}).first(),save=page.locator('button[form="courseForm"]')
  await makeModal.click();await save.waitFor();assert.equal(await save.isDisabled(),true)
  await release('old-spinner');assert.equal(await spin.isVisible(),after);assert.equal(await save.isDisabled(),after);if(!after)await card('Fixture old-spinner:1');await release('latest-spinner');await card('Fixture latest-spinner:1');assert.equal(await save.isEnabled(),true);await page.getByRole('button',{name:'Cancel',exact:true}).press('Enter')
  // Isolate precisely one registered 300-ms callback, so a busy CI VM cannot race our debounce-gap assertion.
  await hold('before-gap');await page.evaluate(()=>{
   const input=document.querySelector('main input.search-field'),native=window.setTimeout;window.setTimeout=function(fn,ms,...args){if(ms!==300)return native(fn,ms,...args);window.releaseFilterGap=()=>fn(...args);return native(()=>{},ms)}
   try{input.value='after-gap';input.dispatchEvent(new Event('input',{bubbles:true}))}finally{window.setTimeout=native}
   if(!window.releaseFilterGap)throw Error('real 300ms debounce not captured')
  });await release('before-gap');assert.equal(hits['after-gap']||0,0);if(after){assert.equal(await cards.count(),0);assert.equal(await spin.isVisible(),true)}else await card('Fixture before-gap:1')
  await page.evaluate(()=>window.releaseFilterGap());await card('Fixture after-gap:1')
  await hold('old-error');await next('later-success');await release('old-error','fail');const oldToast=page.getByText('fixture failure old-error',{exact:true});if(!after)await oldToast.waitFor();else{await page.waitForTimeout(400);assert.equal(await oldToast.count(),0)};await card('Fixture later-success:1')
  delays.set('retry',{type:'fail'});await search.fill('retry');await page.getByText('fixture failure retry',{exact:true}).waitFor();if(after){
    await error.waitFor();assert.equal(await cards.count(),0);delays.set('retry',{type:'empty'});await retry.click();await page.getByText('No courses yet',{exact:true}).waitFor();assert.equal(await retry.count(),0);assert.equal(hits.retry,2)
  }else{assert.equal(await retry.count(),0);await card('Fixture later-success:1')}
  delays.set('malformed',{type:'malformed'});const malformedResponse=page.waitForResponse(r=>new URL(r.url()).searchParams.get('query')==='malformed');await search.fill('malformed');await malformedResponse;await settle();assert.equal(await cards.count(),0)
  if(after){await error.waitFor();delays.delete('malformed');await retry.click();await card('Fixture malformed:2')}else assert.equal(await retry.count(),0)
  await hold('outgoing');await help();await page.goBack({waitUntil:'domcontentloaded'});await card('Fixture initial:2');await release('outgoing');await card('Fixture '+(after?'initial:2':'outgoing:1'))
  // Depart in the same browser task as a native input event; debounce must not start a request after leave.
  await page.getByRole('button',{name:'Me',exact:true}).click();await page.locator('a[href="/teacher/help"]').waitFor()
  await page.evaluate(()=>{const input=document.querySelector('main input.search-field');input.value='queued';input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('a[href="/teacher/help"]').click()})
  await page.getByRole('heading',{name:'Find answers first then use the right path'}).waitFor();await page.waitForTimeout(480);assert.equal(hits.queued||0,after?0:1)
  await page.goBack({waitUntil:'domcontentloaded'});await card('Fixture initial:3');assert.equal(await search.inputValue(),'')
  await next('status');await page.getByRole('button',{name:'Draft',exact:true}).click();await card('Fixture status:2');assert.equal(reads.at(-1).status,'DRAFT')
  // A delayed unscoped dashboard read retains its own response, but must not redraw the filtered management cards.
  delays.set('shared-dashboard',{hold:true});await page.getByRole('button',{name:'Dashboard',exact:true}).click();for(let i=0;i<300&&!pending.has('shared-dashboard');i++)await page.waitForTimeout(20);assert(pending.has('shared-dashboard'));await page.getByRole('button',{name:'Courses',exact:true}).click();await card('Fixture initial:4');await release('shared-dashboard');await card(after?'Fixture initial:4':'Fixture shared-dashboard:1')
  assert(reads.every(v=>v.size==='100'?v.page==='1'&&!v.teacherId:v.teacherId==='12'&&v.page==='1'&&v.size==='10'));assert.deepEqual(writes,[]);assert.deepEqual(crashes,[]);console.log('PASS',mode,JSON.stringify({hits,courseGets:reads.length,writes,crashes}));await page.close()
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
