// Synthetic, read-only browser regression for teacher course cards; never uses a live API.
// Usage: node teacher-course-difficulty-sort.cjs dist [before|after]
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),variant=process.argv[3]||'after',origin='http://127.0.0.1:38439'
const difficulty=['Advanced.qa0','新手.qa1','初级.qa2','INTERMEDIATE.qa3','高级.qa4','beginner.qa5','进阶.qa6','custom.qa7','中级.qa8','入门.qa9']
const rank=[3,0,1,2,3,1,2,0,2,1]
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
 try{
  const metrics=[]
  for(const size of [10,1,0]){
   const rows=difficulty.slice(0,size).map((d,i)=>({id:70+i,title:'Fixture '+i,teacherId:12,status:'published',category:'engineering',...(i===8?{level:d}:{difficulty:d})}))
   const page=await browser.newPage({viewport:{width:1440,height:1000},serviceWorkers:'block',reducedMotion:'reduce'})
   const lists=[],writes=[],errors=[]
   page.setDefaultTimeout(8000)
   await page.addInitScript(()=>{
    localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture')
    window.EventSource=class{addEventListener(){}close(){}}
    // rank() first tests v.startsWith('beginner') for **every** classified synthetic value.
    const original=String.prototype.startsWith; window.__fixtureRankCalls=0
    String.prototype.startsWith=function(prefix,...args){
     if(prefix==='beginner' && String(this).includes('.qa'))window.__fixtureRankCalls++
     return original.call(this,prefix,...args)
    }
   })
   page.on('pageerror',e=>errors.push(e.message));await page.routeWebSocket('**/*',ws=>ws.close())
   await page.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url()),p=u.pathname
    if(req.method()!=='GET'){writes.push(req.method()+' '+p);return r.abort()}
    if(u.origin!==origin)return r.abort()
    if(!p.startsWith('/api/')){
     const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
     return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
    }
    const ok=data=>r.fulfill({json:{code:200,data}})
    if(p==='/api/users/profile')return ok({id:'12',role:'TEACHER',username:'Fixture Teacher'})
    if(p==='/api/courses'){lists.push(Object.fromEntries(u.searchParams));return ok({items:rows,total:size,size:10,page:1,totalPages:1})}
    return ok(/unread.*count/i.test(p)?0:[])
   })
   const cards=page.locator('main.flex-1 h3').filter({hasText:'Fixture '})
   const listResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/courses')
   await Promise.all([listResponse,page.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'})])
   if(size)await cards.last().waitFor()
   const source=rows.map((_,i)=>i)
   async function verify(direction){
    const expected=[...source].sort((a,b)=>direction?direction*(rank[a]-rank[b]):0).map(i=>'Fixture '+i)
    assert.deepEqual(await cards.allTextContents(),expected)
   }
   await verify(0)
   const counts=[]
   for(const [label,dir] of [['难度从低到高',1],['难度从高到低',-1],['默认',0]]){
    await page.locator('main.flex-1 button.ui-pill--select').first().click()
    await page.evaluate(()=>window.__fixtureRankCalls=0)
    await page.locator('.ui-popover-menu').getByRole('button',{name:label,exact:true}).click()
    await verify(dir)
    const n=await page.evaluate(()=>window.__fixtureRankCalls)
    if(!dir||size<2)assert.equal(n,0)
    else if(variant==='after')assert.equal(n,size)
    else assert.ok(n>size)
    counts.push(n)
   }
   assert.equal(lists.length,1);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
   metrics.push({size,ranksAscDescDefault:counts,lists,writes,errors})
   await page.close()
  }
  console.log('PASS '+variant,JSON.stringify(metrics))
 } finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
