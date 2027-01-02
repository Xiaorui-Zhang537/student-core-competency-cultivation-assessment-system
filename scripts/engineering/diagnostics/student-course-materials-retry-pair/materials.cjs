// Actual compiled enrolled-course page. Only fixture GETs; never real data.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after';assert(['before','after'].includes(mode))
const origin='http://127.0.0.1:39712',files='/api/files/related'
const expected=['/api/courses/7','/api/lessons/course/7','/api/lessons/course/7/student-progress','/api/students/courses/7/progress','/api/students/courses/7/participants','/api/students/assignments']
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function until(fn,label){let end=Date.now()+10000;while(!await fn()){assert(Date.now()<end,label);await sleep(20)}}
const ok=data=>({json:{code:200,data}}),failure={status:503,json:{message:'Fixture file list unavailable'}}
const rows=[{id:50,originalName:'synthetic-course-file.pdf',fileSize:100}]
async function run(b,s){
 const zh=s==='business-cn',p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1080}});p.setDefaultTimeout(8000)
 const errors=[],outside=[],reads=[],held=[]
 const heading=p.getByRole('heading',{name:'Fixture lesson',exact:true}),empty=p.getByText(zh?'暂无资料':'No materials',{exact:true}),file=p.getByText(rows[0].originalName,{exact:true})
 const warning=p.getByText(zh?'课程资料暂时无法加载。':'The course materials could not be loaded.',{exact:true})
 const retry=p.getByRole('alert').filter({has:warning}).getByRole('button',{name:zh?'重试':'Retry',exact:true})
 const key=k=>reads.filter(x=>x.pathname===k),siblings=()=>expected.map(k=>key(k).length)
 const frame=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 const reply=async(i,data)=>{await until(()=>held[i],'fixture GET '+i);const response=p.waitForResponse(r=>r.request()===held[i].request());await held[i].fulfill(data);await(await response).finished();await frame()}
 try{
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(zh=>{localStorage.setItem('locale',zh?'zh-CN':'en-US');localStorage.setItem('token','fixture');localStorage.setItem('userId','2002');window.EventSource=class{addEventListener(){}close(){}}},zh)
  await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(u.origin!==origin||req.method()!=='GET'){outside.push(req.method()+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
   reads.push(u)
   if(k==='/api/users/profile')return r.fulfill(ok({id:'2002',username:'Fixture',role:'STUDENT'}))
   if(k===expected[0])return r.fulfill(ok({id:7,title:'Synthetic course'}))
   if(k===expected[1])return r.fulfill(ok([{id:12,title:'Fixture lesson',orderIndex:1}]))
   if(k===expected[2])return r.fulfill(ok([{lessonId:12,progress:20}]))
   if(k===expected[3])return r.fulfill(ok({progress:20}))
   if(k===expected[4])return r.fulfill(ok({teachers:[],classmates:[]}))
   if(k===expected[5])return r.fulfill(ok({items:[],total:0}))
   if(k===files){assert.deepEqual(Object.fromEntries(u.searchParams),{purpose:'course_material',relatedId:'7'});held.push(r);return}
   return r.fulfill(ok(k.includes('unread')?0:[]))
  })
  await p.goto(origin+'/student/courses/7',{waitUntil:'domcontentloaded'})
  await heading.waitFor();await until(()=>held.length===1&&siblings().every(n=>n===1),'initial parallel reads')
  await frame();assert.equal(await file.count(),0)
  assert.equal(await empty.count(),after?0:1)
  assert.equal(await retry.count(),0)
  if(s==='healthy'||s==='empty'||s==='wrapped'){
   await reply(0,s==='empty'?ok([]):s==='wrapped'?{json:{data:rows}}:ok(rows))
   await (s==='empty'?empty:file).waitFor()
   assert.equal(await retry.count(),0);assert.equal(await empty.count(),s==='empty'?1:0)
  }else{
   await reply(0,s==='malformed'?ok({unexpected:true}):s==='business-cn'?{json:{code:503,data:null,message:'Fixture server unavailable'}}:failure)
   if(!after){
    // Previous code displays a confirmed-empty label even on a failed GET or object-shaped response.
    if(s==='malformed'){assert.equal(await file.count(),0);assert.equal(await retry.count(),0)}
    else await empty.waitFor()
    assert.equal(await retry.count(),0);assert.equal(held.length,1)
   }else{
    await warning.waitFor();assert.equal(await empty.count(),0);assert.equal(await file.count(),0)
    await retry.evaluate(el=>{el.click();el.click()});await until(()=>held.length===2,'one explicit material retry')
    await frame();assert.equal(await retry.count(),0);assert.equal(await empty.count(),0);assert.deepEqual(siblings(),[1,1,1,1,1,1])
    if(s==='leave'){
      await p.getByRole('button',{name:'Course Assignments',exact:true}).click();await p.waitForURL('**/student/assignments?courseId=7')
      await reply(1,failure);assert.equal(await warning.count(),0);assert.equal(await empty.count(),0)
    }else if(s==='again'){
      await reply(1,failure);await retry.waitFor()
      await retry.click();await reply(2,ok(rows));await file.waitFor()
    }else{
      const blank=s==='recover-empty';await reply(1,blank?ok([]):ok(rows));await (blank?empty:file).waitFor()
      assert.equal(await retry.count(),0);assert.equal(await warning.count(),0)
    }
   }
  }
  if(s!=='leave'||!after){assert.deepEqual(siblings(),[1,1,1,1,1,1]);await heading.waitFor()}
  const count=after?(s==='again'?3:['healthy','empty','wrapped'].includes(s)?1:2):1
  assert.equal(held.length,count);assert.deepEqual(errors,[]);assert.deepEqual(outside,[])
  console.log('PASS',mode,s,JSON.stringify({materialGET:held.length,siblings:siblings(),foreign:outside.length,errors:errors.length}))
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE});try{for(const s of ['healthy','empty','wrapped','http','business-cn','malformed','recover-empty','again','leave'])await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
