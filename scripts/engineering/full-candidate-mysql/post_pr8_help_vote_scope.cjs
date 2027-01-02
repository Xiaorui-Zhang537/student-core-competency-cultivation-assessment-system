// Production Vue routes/DOM, offline JSON fixtures. The only allowed writes are the recorded synthetic votes.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [distPath, mode] = process.argv.slice(2), after = mode === 'after'
assert.ok(['before','after'].includes(mode))
const dist = path.resolve(distPath), origin = 'http://127.0.0.1:49763'
const rows = ['alpha','beta'].map((slug,i)=>({id:i+1,slug,categoryId:9,title:'Fixture '+slug,contentMd:'List '+slug,upVotes:0,downVotes:0}))
function gate(){let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise}}
async function run(browser,name,role,locale){
 const page=await browser.newPage({viewport:{width:1300,height:950},reducedMotion:'reduce',serviceWorkers:'block'})
 page.setDefaultTimeout(45000);page.setDefaultNavigationTimeout(120000)
 const zh=locale==='zh-CN', detail=page.locator('#articleDetail'), area=page.locator('#articles')
 const yes=detail.getByRole('button').nth(1), no=detail.getByRole('button').nth(2)
 const thanks=page.getByText(zh?'感谢反馈':'Thanks for your feedback',{exact:true})
 const checkThanks=async expected=>{if(expected){await thanks.waitFor()}else{await page.waitForTimeout(350);assert.equal(await thanks.count(),0)}}
 const holds=[], details=[], votes=[], denied=[], faults=[], lists=[]
 const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 const ready=async()=>{await area.getByRole('heading',{name:'Fixture beta',exact:true}).waitFor()}
 const open=async slug=>{await area.getByRole('heading',{name:'Fixture '+slug,exact:true}).click();await detail.getByRole('heading',{name:'Fixture '+slug,exact:true}).waitFor();await frames()}
 const back=async()=>{await detail.getByRole('button').first().click();await ready()}
 const article=async (slug,text)=>{assert.equal(await detail.getByRole('heading').innerText(),'Fixture '+slug);assert.equal((await detail.locator('.help-md').innerText()).trim(),text)}
 const vote=async (id,helpful)=>{
  const n=holds.length
  const seen=page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/api/help/articles/'+id+'/feedback')
  await (helpful?yes:no).click();await seen
  for(let i=0;holds.length<=n && i<1000;i++)await new Promise(r=>setTimeout(r,10))
  assert.deepEqual(votes[n],{id,helpful:String(helpful),body:'null'})
 }
 const release=async(i,status=200)=>{holds[i].resolve(status);await page.waitForFunction(i=>window.feedbacks[i]?.done,i);await frames()}
 const listCount=async slug=>{const title=area.getByRole('heading',{name:'Fixture '+slug,exact:true});await title.locator('..').getByText(zh?'7 人觉得有帮助':'7 found this helpful',{exact:true}).waitFor()}
 try{
  await page.addInitScript(locale=>{
   localStorage.setItem('token','fixture-only');localStorage.setItem('locale',locale)
   window.EventSource=class{addEventListener(){} close(){}}
   window.feedbacks=[];const orig=XMLHttpRequest.prototype.open
   XMLHttpRequest.prototype.open=function(method,url,...rest){
    if(method.toUpperCase()==='POST'&&/\/help\/articles\/\d+\/feedback$/.test(new URL(url,location.href).pathname)){
     const rec={done:false};window.feedbacks.push(rec);this.addEventListener('loadend',()=>rec.done=true,{once:true})
    }
    return orig.call(this,method,url,...rest)
   }
  },locale)
  page.on('pageerror',e=>faults.push(e.message))
  await page.routeWebSocket('**/*',s=>s.close())
  await page.route('**/*',async rt=>{
   const req=rt.request(),u=new URL(req.url()),p=u.pathname,ok=data=>rt.fulfill({json:{code:200,data}})
   if(u.origin!==origin){denied.push(u.origin);return rt.abort()}
   if(req.method()!=='GET'){
    const m=p.match(/^\/api\/help\/articles\/(1|2)\/feedback$/)
    if(req.method()!=='POST'||!m){denied.push(req.method()+' '+p);return rt.abort()}
    const id=Number(m[1]),helpful=u.searchParams.get('helpful'),c=gate()
    assert.deepEqual([...u.searchParams.keys()],['helpful'])
    votes.push({id,helpful,body:req.postData()});holds.push(c)
    const status=await c.promise;if(page.isClosed())return
    return status===200?ok({...rows[id-1],upVotes:helpful==='true'?7:0,downVotes:helpful==='false'?1:0,contentMd:'Vote result '+rows[id-1].slug}):rt.fulfill({status,json:{code:status,message:'Fixture unavailable'}})
   }
   if(!p.startsWith('/api/')){
    const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html');return file.startsWith(dist+path.sep)?rt.fulfill({path:file}):rt.abort()
   }
   if(p==='/api/users/profile')return ok({id:44,role,username:'Fixture'})
   if(p==='/api/help/categories')return ok([{id:9,name:'Fixture'}])
   if(p==='/api/help/articles'){lists.push(p);return ok(rows)}
   if(p.startsWith('/api/help/articles/')){
    const slug=p.split('/').at(-1),row=rows.find(x=>x.slug===slug)
    assert.equal(u.searchParams.get('inc'),'true');assert.ok(row);details.push(slug)
    return ok({...row,contentMd:'Read '+details.length+' '+slug})
   }
   return ok(p.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(p)?0:[])
  })
  await page.goto(origin+'/'+role.toLowerCase()+'/help',{waitUntil:'domcontentloaded'});await ready();await open('alpha');await article('alpha','Read 1 alpha')
  await vote(1,true);assert.equal(await yes.isDisabled(),true)
  if(name==='ordinary'){
   await release(0);await article('alpha','Vote result alpha');await thanks.waitFor();assert.equal(await yes.isDisabled(),false);await back();await listCount('alpha')
  }else if(name==='current failure and retry'){
   await release(0,503);await article('alpha','Read 1 alpha');assert.equal(await thanks.count(),0);assert.equal(await yes.isDisabled(),false)
   await vote(1,false);await release(1);await article('alpha','Vote result alpha');await thanks.waitFor()
  }else if(name==='return to list'){
   await back();await release(0);await listCount('alpha');await checkThanks(!after)
  }else{
   if(name==='leave route and return'){
    await page.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/student/courses'))
    await page.waitForURL('**/student/courses');await frames()
    await page.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/student/help'))
    await ready()
   }else await back()
   const next=name==='reopen same'?'alpha':'beta'
   await open(next);await article(next,'Read 2 '+next)
   if(name==='reopen same')assert.equal(await yes.isDisabled(),true)
   else if(name!=='leave route and return')assert.equal(await yes.isDisabled(),!after)
   if(name==='vote on next'&&after)await vote(2,false)
   const failure=name==='stale failure'
   await release(0,failure?503:200)
   await article(after||failure?next:'alpha',after||failure?'Read 2 '+next:'Vote result alpha')
   await checkThanks(!after&&!failure)
   if(name==='vote on next'&&after){
    assert.equal(await no.isDisabled(),true);await release(1);await article('beta','Vote result beta');await thanks.waitFor()
   }
   assert.equal(await yes.isDisabled(),false)
   if(!failure){await back();await listCount('alpha')}
  }
  const second=['ordinary','current failure and retry','return to list'].includes(name)?[]:[name==='reopen same'?'alpha':'beta']
  assert.deepEqual(details,['alpha',...second]);assert.equal(lists.length,name==='leave route and return'?2:1)
  assert.equal(votes.length,name==='current failure and retry'||(after&&name==='vote on next')?2:1)
  assert.deepEqual(denied,[]);if(name!=='current failure and retry'&&(after||name!=='stale failure'))assert.deepEqual(faults,[])
  console.log(JSON.stringify({mode,name,role,locale,details,votes,lists:lists.length,uncaught:faults.length}))
 }finally{holds.forEach(g=>g.resolve(200));await page.close()}
}
;(async()=>{
 const exe=process.env.CHROMIUM_EXECUTABLE,binary=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
 const b=await chromium.launch({headless:true,args:binary?.args,executablePath:exe||await binary.executablePath()})
 try{for(const [name,role,lang] of [['late vote','STUDENT'],['reopen same','TEACHER','zh-CN'],['vote on next','ADMIN'],['return to list','STUDENT'],['leave route and return','STUDENT'],['stale failure','ADMIN'],['ordinary','TEACHER'],['current failure and retry','STUDENT']]){
  if(!process.env.ONLY_CASE||new RegExp(process.env.ONLY_CASE).test(name))await run(b,name,role,lang||'en-US')
 }}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
