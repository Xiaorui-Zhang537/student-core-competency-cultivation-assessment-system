// Real admin personnel route, synthetic loopback requests and export bytes.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),after=process.argv[3]==='after'
const origin='http://127.0.0.1:39692',users='/api/admin/users',endpoint='/api/admin/exports/users.csv',csv=Buffer.from('id,name\n1,Synthetic\n')
async function wait(f){for(let i=0;i<2000;i++){if(await f())return;await new Promise(r=>setTimeout(r,10))}throw Error('timeout')}
async function run(b,scenario){
 const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',acceptDownloads:true})
 const list=[],counts=[],exports=[],downloads=[],writes=[],external=[],errors=[]
 try {
  p.setDefaultTimeout(20000)
  await p.addInitScript(()=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}
   window.exportDone=0;const open=XMLHttpRequest.prototype.open
   XMLHttpRequest.prototype.open=function(method,url,...rest){if(String(url).includes('/admin/exports/users.csv'))this.addEventListener('loadend',()=>window.exportDone++,{once:true});return open.call(this,method,url,...rest)}
  })
  p.on('pageerror',e=>errors.push(e.message));p.on('download',d=>downloads.push(d));await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname,q=u.searchParams
   if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
   if(u.origin!==origin){external.push(k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k===users){
    if(q.get('size')==='1'){counts.push(u.search);return ok({items:[],total:40})}
    const role=q.get('role')||'user',page=q.get('page'),keyword=q.get('keyword')||''
    list.push([role,page,keyword,q.get('status')||''])
    return ok({items:[{id:42,username:[role,page,keyword].join('|'),role:role==='user'?'student':role,status:'active'}],total:40,totalPages:2})
   }
   if(k===endpoint){exports.push({r,role:q.get('role'),keyword:q.get('keyword'),status:q.get('status')});return}
   return ok(/unread.*count/i.test(k)?0:[])
  })
  const main=p.getByRole('main'),row=(role,page=1,keyword='project')=>main.getByText([role,page,keyword].join('|'),{exact:true})
  const btn=name=>main.getByRole('button',{name,exact:true})
  const settle=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const exportBtn=main.getByRole('button',{name:/export csv/i})
  await p.goto(origin+'/admin/people?tab=teachers&q=project&status=active',{waitUntil:'domcontentloaded'})
  await row('teacher').waitFor();await wait(()=>counts.length===4);await wait(()=>list.length>=(after?1:3));await settle()
  assert.equal(list.length,after?1:3)
  if(scenario==='lazy'){
   const input=main.getByRole('textbox').first()
   await input.fill('next');await row('teacher',1,'next').waitFor();await wait(()=>list.length>=(after?2:6));await settle()
   assert.equal(list.length,after?2:6)
   await main.locator('button[title="下一页"]:visible,button[title="Next"]:visible').first().click();await row('teacher',2,'next').waitFor()
   await btn('Students').click();await row('student',1,'next').waitFor()
   await btn('Users').click();await row('user',1,'next').waitFor()
   await btn('Teachers').click();await row('teacher',2,'next').waitFor();await settle()
   assert.equal(list.length,after?5:7)
   assert.equal(counts.length,4)
  }else{
   await exportBtn.click();await wait(()=>exports[0]);assert.deepEqual([exports[0].role,exports[0].keyword,exports[0].status],['teacher','project','active'])
   await btn('Students').click();await row('student').waitFor()
   const done=await p.evaluate(()=>window.exportDone)+1
   await exports[0].r.fulfill({contentType:'text/csv',body:csv});await p.waitForFunction(n=>window.exportDone>=n,done);await settle()
   if(after)assert.equal(downloads.length,0)
   else{await wait(()=>downloads[0]);assert.equal(downloads[0].suggestedFilename(),'people_students.csv');assert.deepEqual(fs.readFileSync(await downloads[0].path()),csv)}
   await exportBtn.click();await wait(()=>exports[1]);assert.deepEqual([exports[1].role,exports[1].keyword,exports[1].status],['student','project','active'])
   await exports[1].r.fulfill({contentType:'text/csv',body:csv});await wait(()=>downloads[after?0:1]);const d=downloads[after?0:1];assert.equal(d.suggestedFilename(),'people_students.csv');assert.deepEqual(fs.readFileSync(await d.path()),csv)
  }
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[])
  console.log(after?'after':'before',scenario,JSON.stringify({list,counts:counts.length,exports:exports.map(({role,keyword,status})=>[role,keyword,status]),downloads:downloads.map(d=>d.suggestedFilename()),writes,external,errors}))
 }catch(e){console.log('DEBUG',list,counts,await p.locator('body').innerText());throw e}
 finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']});try{for(const s of ['lazy','export'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
