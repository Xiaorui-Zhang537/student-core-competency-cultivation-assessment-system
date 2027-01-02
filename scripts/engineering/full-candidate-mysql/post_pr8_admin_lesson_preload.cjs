// Observe the built admin course detail route, synthetic GETs only.
const assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist=path.resolve(process.argv[2]), after=process.argv[3]==='after'
assert.ok(['before','after'].includes(process.argv[3]))
const origin='http://127.0.0.1:39143', lesson='/api/lessons/course/51'
const rows=Array.from({length:201},(_,i)=>({id:i+1,title:'Synthetic lesson '+(i+1),courseId:51,content:'x'.repeat(1024),orderIndex:i}))
function gate(){let release; return {wait:new Promise(r=>release=r),open:()=>release()}}
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  for(const mode of (after?['normal','empty','legacy400','malformed','throttled','race','race-error','exit-error']:['normal','empty','race'])){
   const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1320,height:900}});p.setDefaultTimeout(45000)
   const meta=gate(),snapshot=gate(),seen=gate(),errors=[],writes=[],external=[]
   let paged=0,full=0,lessonBytes=0,lessonRows=0,received=false
   const delayed=['race','race-error','exit-error'].includes(mode), content=mode.startsWith('race')
   try{
    await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','zh-CN');window.EventSource=class{addEventListener(){}close(){}}})
    await p.routeWebSocket('**/*',ws=>ws.close())
    p.on('pageerror',e=>errors.push(e.message))
    await p.route('**/*',async r=>{
     const req=r.request(),u=new URL(req.url()),k=u.pathname
     if(req.method()!=='GET'){writes.push(k);return r.abort()}
     if(u.origin!==origin){external.push(u.origin);return r.abort()}
     if(!k.startsWith('/api/')){
      const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
      return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()
     }
     const ok=data=>r.fulfill({json:{code:200,data}})
     const record=async(payload,n)=>{const body=JSON.stringify({code:200,data:payload});lessonBytes+=Buffer.byteLength(body);lessonRows+=n
      await r.fulfill({contentType:'application/json',body});received=true}
     if(k==='/api/users/profile')return ok({id:14,role:'ADMIN',username:'Fixture'})
     if(k==='/api/admin/courses/51'){if(delayed)await meta.wait;return ok({course:{id:51,title:'Fixture course'},activeEnrollments:0})}
     if(k===lesson+'/page'){
      paged++;assert.deepEqual(Object.fromEntries(u.searchParams),{page:'1',size:'1'})
      seen.open();if(delayed)await snapshot.wait
      if(['legacy400','race-error','exit-error','throttled'].includes(mode)){
       const code=mode==='throttled'?429:400
       await r.fulfill({status:code,json:{code,message:'Synthetic fixture'}});received=true;return
      }
      if(mode==='malformed')return record({items:[],total:null},0)
      const items=mode==='empty'?[]:rows.slice(0,1)
      return record({items,total:mode==='empty'?0:201,page:1,size:1,totalPages:mode==='empty'?0:201},items.length)
     }
     if(k===lesson){
      const requestNumber=++full
      if(!after && requestNumber===1){seen.open();if(delayed)await snapshot.wait}
      const data=content&&(after||requestNumber===2)?rows.slice(0,2):mode==='empty'?[]:rows
      return record(mode==='legacy400'?{data}:data,data.length)
     }
     if(/\/teachers\/analytics\/course\/51$/.test(k))return ok({totalStudents:5,totalAssignments:3})
     if(/\/teachers\/analytics\/course\/51\/students|\/admin\/ability-reports|\/admin\/courses/.test(k))return ok({items:[],total:0,page:1,size:20,totalPages:0})
     return ok(/unread.*count/i.test(k)?0:[])
    })
    await p.goto(origin+'/admin/courses/51'+(content?'?tab=content':''),{waitUntil:'domcontentloaded'})
    const main=p.locator('main.flex-1'),badge=main.locator('button.glass-interactive .text-3xl').first()
    const expect=async value=>{await badge.waitFor();await p.waitForFunction(v=>document.querySelector('main.flex-1 button.glass-interactive .text-3xl')?.textContent.trim()===v,String(value))}
    await seen.wait;meta.open()
    await main.getByText('Fixture course',{exact:true}).first().waitFor()
    if(content){await expect(2);const finished=p.waitForResponse(r=>new URL(r.url()).pathname===lesson+(after?'/page':''));snapshot.open();await(await finished).finished();await p.waitForLoadState('networkidle');await expect(after?2:201)}
    else if(mode==='exit-error'){
     await main.getByRole('button',{name:'返回',exact:true}).click();await p.waitForURL(u=>u.pathname==='/admin/courses')
     const finished=p.waitForResponse(r=>new URL(r.url()).pathname===lesson+'/page');snapshot.open();await(await finished).finished();await p.waitForLoadState('networkidle')
    }else{await p.waitForLoadState('networkidle');await expect(['empty','throttled'].includes(mode)?'--':201)}
    assert(received);assert.equal(paged,after?1:0)
    assert.equal(full,after?(content||['legacy400','malformed'].includes(mode)?1:0):(content?2:1))
    if(mode==='normal'){assert.equal(lessonRows,after?1:201);assert(after?lessonBytes<2500:lessonBytes>200000)}
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.deepEqual(external,[])
    console.log(JSON.stringify({mode,after,paged,full,lessonRows,lessonBytes,nonGET:0,pageErrors:0}))
   }finally{meta.open();snapshot.open();await p.close()}
  }
 }finally{await browser.close()}
}
const watchdog=setTimeout(()=>{console.error('Course detail fixture timed out');process.exit(1)},240000)
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(watchdog))
