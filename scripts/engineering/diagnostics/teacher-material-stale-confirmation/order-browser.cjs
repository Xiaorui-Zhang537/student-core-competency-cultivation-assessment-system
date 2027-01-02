// Compiled teacher route, two physical chip clicks, delayed synthetic API replies and an in-memory mock upload.
// Every request is intercepted in Playwright. No backend, external account or real course is contacted.
const A=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],url='http://127.0.0.1:39633',title='Lesson Fixture'
A(['baseline','candidate'].includes(mode))
const wait=async(fn,what)=>{const t=Date.now()+14000;while(!await fn()){A(Date.now()<t,what);await new Promise(r=>setTimeout(r,15))}}
const frame=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
async function test(browser,late) {
 const pg=await browser.newPage({serviceWorkers:'block',locale:'en-US',reducedMotion:'reduce',viewport:{width:1400,height:1000}})
 const main=pg.locator('main'),row=main.locator('[draggable=true]').filter({has:pg.getByText(title,{exact:true})}),chips=row.locator('.ui-chip')
 const ids=[1,2,3,4],library=ids.map(id=>({id,originalName:'Library '+id})),server=[2,1].map(id=>({id,originalName:'New server '+id}))
 let libReads=0,bindReads=0,uploads=0,oldFinal,refresh;const puts=[],errors=[],unexpected=[]
 const names=()=>chips.allTextContents().then(xs=>xs.map(x=>x.trim()))
 const expectChips=async x=>wait(async()=>JSON.stringify(await names())===JSON.stringify(x.map(id=>'Library '+id)),'chip order: '+x)
 const fallback=text=>row.getByText(text,{exact:true}).first().waitFor()
 try{
 pg.setDefaultTimeout(17000)
 await pg.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','synthetic');window.EventSource=class{addEventListener(){}close(){}}})
 pg.on('pageerror',e=>errors.push(e.message));await pg.routeWebSocket('**/*',ws=>ws.close())
 await pg.route('**/*',async r=>{
  const q=r.request(),u=new URL(q.url()),k=u.pathname,method=q.method()
  const ok=data=>r.fulfill({json:{code:200,data}}),err=()=>r.fulfill({status:503,json:{message:'Simulated temporary read failure'}})
  if(u.origin!==url){unexpected.push('origin '+u.origin);return r.abort()}
  if(method==='PUT'&&k==='/api/lessons/70100/content'){puts.push(q.postDataJSON());return ok({})}
  if(method==='POST'&&k==='/api/files/upload'){uploads++;return ok({id:987})}
  if(method!=='GET'){unexpected.push(method+' '+k);return r.abort()}
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');A(f.startsWith(dist+path.sep));return fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
  if(k==='/api/users/profile')return ok({id:19,role:'TEACHER',username:'Fixture'})
  if(k==='/api/courses/701')return ok({id:701,teacherId:19,title:'Course'})
  if(k==='/api/files/related'){
    A.equal(u.searchParams.get('relatedId'),'701');const purpose=u.searchParams.get('purpose')
    if(purpose==='course_video')return ok([]);A.equal(purpose,'course_material')
    if(++libReads===1)return ok(library);if(libReads===2){refresh=r;return}unexpected.push('extra library read');return r.abort()
  }
  if(k==='/api/lessons/course/701')return ok([{id:70100,courseId:701,title}])
  if(k==='/api/lessons/70100/materials'){
    bindReads++
    if(bindReads===1)return ok(library)
    if(bindReads===2||bindReads===3){A.equal(puts.length,1);return err()}
    if(bindReads===4){A.equal(puts.length,1);oldFinal=r;return}
    if(bindReads===5){A.equal(puts.length,2);return ok(server)}
    unexpected.push('extra confirmation read');return r.abort()
  }
  if(k==='/api/assignments')return ok({items:[],total:0})
  return ok(/unread.*count/i.test(k)?0:[])
 })
 await pg.goto(url+'/teacher/courses/701',{waitUntil:'domcontentloaded'});await expectChips(ids)
 await chips.last().click();await wait(()=>!!oldFinal,'old third read pending');await expectChips([1,2,3])
 await chips.last().click();await expectChips([2,1])
 A.deepEqual(puts,[{materialFileIds:[1,2,3]},{materialFileIds:[1,2]}])
 // A normal library refresh switches ready chips to the server-confirmed fallback names.
 await main.locator('input[type=file]').first().setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('fixture')})
 await wait(()=>!!refresh,'held mock library refresh');await fallback('New server 2, New server 1')
 const done=pg.waitForEvent('requestfinished',{predicate:req=>req===oldFinal.request(),timeout:12000})
 await oldFinal.fulfill(late==='error'?{status:503,json:{message:'Old synthetic read failed'}}:{json:{code:200,data:ids.slice(0,3).map(id=>({id,originalName:'Old '+id}))}})
 await done;await frame(pg)
 const expected=mode==='baseline'&&late==='error'?'Library 2, Library 1':'New server 2, New server 1'
 await fallback(expected)
 await refresh.fulfill({json:{code:200,data:library}});await expectChips([2,1])
 A.equal(libReads,2);A.equal(uploads,1);A.equal(bindReads,5);A.deepEqual(errors,[]);A.deepEqual(unexpected,[])
 console.log('PASS compiled',mode,'late',late,'fallback:',expected,'; ready chips: Library 2, Library 1; 2 real chip clicks, 2 PUT, 1 initial + 4 confirmation GET, 1 mock upload')
 }catch(e){console.error('FAIL compiled',mode,late,{puts,libReads,bindReads,uploads,errors,unexpected});throw e}
 finally{await pg.close()}
}
;(async()=>{const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{await test(browser,'error');await test(browser,'success')}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
