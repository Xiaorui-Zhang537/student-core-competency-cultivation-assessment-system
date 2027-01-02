// Exercise the two date-time pickers together in the existing scheduled assignment form.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [directory,mode]=process.argv.slice(2);assert(['before','after'].includes(mode))
const dist=path.resolve(directory),origin='http://127.0.0.1:39832',start='2099-05-02 08:25:00',due='2099-05-11 12:15:00',newDue='2099-05-17 12:15:00'
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
try{
 const p=await b.newPage({timezoneId:'Asia/Hong_Kong',locale:'en-US',viewport:{width:1440,height:960},reducedMotion:'reduce',serviceWorkers:'block'})
 const row={id:'11',courseId:'51',title:'Scheduled fixture',description:'Fixture',assignmentType:'normal',status:'scheduled',publishAt:start,dueDate:due}
 const writes=[],errors=[];let listReads=0
 p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',w=>w.close())
 await p.addInitScript(()=>{for(const [k,v] of Object.entries({token:'fixture-only',locale:'en-US',backgroundLight:'none',backgroundDark:'none'}))localStorage.setItem(k,v);window.EventSource=class{close(){}addEventListener(){}}})
 await p.route('**/*',r=>{const req=r.request(),u=new URL(req.url()),k=u.pathname
  if(u.origin!==origin){if(req.method()!=='GET')errors.push('external write');return r.abort()}
  const ok=data=>r.fulfill({json:{code:200,data}}),pack=items=>({items,page:1,size:10,total:items.length,totalPages:1})
  if(req.method()!=='GET'){if(req.method()!=='PUT'||k!=='/api/assignments/11'){errors.push(req.method()+' '+k);return r.abort()}const v=req.postDataJSON();writes.push(v);Object.assign(row,v);return ok(row)}
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
  if(k==='/api/assignments'){listReads++;return ok(pack([row]))}
  return ok(k==='/api/users/profile'?{id:12,role:'TEACHER',username:'Fixture'}:k==='/api/courses'?pack([{id:51,title:'Fixture course',teacherId:12}]):/unread.*count/i.test(k)?0:[])
 })
 const main=p.locator('main'),form=p.locator('#assignmentForm'),pickers=form.locator('button[id^=gdtp]'),publish=pickers.nth(0),deadline=pickers.nth(1),panel=p.locator('body > div.popover-glass')
 const stamp=s=>p.evaluate(v=>new Date(v).toLocaleString(),s.replace(' ','T')),day=d=>panel.locator('button.day-btn').filter({hasText:new RegExp('^'+d+'$')})
 const edit=async()=>{await main.getByRole('heading',{name:'Scheduled fixture',exact:true}).waitFor();await main.getByRole('button',{name:'Edit',exact:true}).click();await deadline.waitFor();assert.equal(await pickers.count(),2)}
 await p.goto(origin+'/teacher/assignments',{waitUntil:'domcontentloaded'});await edit()
 assert.equal(await publish.innerText(),await stamp(start));assert.equal(await deadline.innerText(),await stamp(due))
 await publish.click();await day(7).click();await p.mouse.click(3,3);await panel.waitFor({state:'hidden'})
 assert.equal(await publish.innerText(),await stamp(mode==='after'?start:'2099-05-07 08:25:00'));assert.equal(await deadline.innerText(),await stamp(due))
 await deadline.click();await day(17).click();await panel.locator('button.btn-confirm').click();assert.deepEqual(writes,[])
 const before=listReads;await p.locator('button[form="assignmentForm"]').click();await form.waitFor({state:'hidden'});await edit()
 assert.ok(listReads>before);assert.equal(writes.length,1);assert.equal(writes[0].status,'scheduled');assert.equal(writes[0].publishAt,start);assert.equal(writes[0].dueDate,newDue)
 assert.equal(await publish.innerText(),await stamp(start));assert.equal(await deadline.innerText(),await stamp(newDue));assert.deepEqual(errors,[])
 console.log('PASS',mode,'two scheduled date-time controls keep independent state',JSON.stringify({publishAt:writes[0].publishAt,dueDate:writes[0].dueDate,writeCount:writes.length}))
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
