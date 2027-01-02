// Paired actual entry-point regression. Usage: node SCRIPT DIST before|after
// All requests intercepted; synthetic GET responses only, no real accounts.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert.ok(['before','after'].includes(mode))
const origin = 'http://127.0.0.1:47322'
const first = 'a.b R&D C++ a.b [x] zextra', second = 'Ωmega'
const patterns = ['(a\\.b)','(R&amp;D)','(C\\+\\+)','(\\[x\\])','(Ωmega)']
const sample = 'A.B + r&d / c++ [X] | zextra | Ωmega + ΩMEGA'
const rows = (n, prefix) => Array.from({length:n},(_,i)=>({
 id:100+i,slug:'fixture-'+i,categoryId:1,title:prefix+i+' '+sample+' <b>literal</b>',
 contentMd:sample+' <b>excerpt</b>',updatedAt:'2026-12-01T09:00:00'
}))
;(async () => {
 const exe=process.env.CHROMIUM_EXECUTABLE
 const binary=!exe && (await import(require.resolve('@sparticuz/chromium'))).default
 const browser=await chromium.launch({headless:true,args:binary?.args,executablePath:exe||await binary.executablePath()})
 try {
  const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(15000)
  const writes=[],errors=[],searches=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.addInitScript(patterns=>{
   localStorage.setItem('token','fixture-only');localStorage.setItem('locale','en-US')
   window.EventSource=class{addEventListener(){}close(){}}
   window.highlightCounts=Object.fromEntries(patterns.map(p=>[p,0]))
   window.RegExp=new Proxy(RegExp,{construct(target,args,newTarget){
    if(Object.hasOwn(window.highlightCounts,args[0])&&args[1]==='ig')window.highlightCounts[args[0]]++
    return Reflect.construct(target,args,newTarget)
   }})
  },patterns)
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),p=url.pathname
   if(req.method()!=='GET'){writes.push(req.method()+' '+p);return route.abort()}
   if(url.origin!==origin)return route.abort()
   if(!p.startsWith('/api/')){
    const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
    return file.startsWith(dist+path.sep)?route.fulfill({path:file}):route.abort()
   }
   const ok=data=>route.fulfill({json:{code:200,data}})
   if(p==='/api/users/profile')return ok({id:42,role:'STUDENT',username:'Fixture'})
   if(p==='/api/help/categories')return ok([{id:1,name:'Fixture category'}])
   if(p==='/api/help/articles'){
    const q=url.searchParams.get('q')||'',sort=url.searchParams.get('sort'),category=url.searchParams.get('categoryId')||''
    searches.push({q,sort,category}); return ok(!q?rows(24,'Default '):category==='1'?[]:rows(q===second?7:24,sort==='latest'?'Latest ':'Search '))
   }
   return ok(p.endsWith('/paged')?{items:[],total:0}:/unread.*count/i.test(p)?0:[])
  })
  const cards=page.locator('#articles h3'),field=page.locator('#articles input').first()
  async function check(n,prefix,marks){
   await page.waitForFunction(([n,prefix])=>{
    const list=document.querySelectorAll('#articles h3')
    return list.length===n && (!n||list[0].textContent.startsWith(prefix))
   },[n,prefix])
   const list=await cards.evaluateAll(els=>els.map(el=>{
    const excerpt=el.nextElementSibling
    return [el.textContent,Array.from(el.querySelectorAll('mark'),x=>x.textContent),!!el.querySelector('b'),Array.from(excerpt.querySelectorAll('mark'),x=>x.textContent),excerpt.textContent]
   }))
   for(const [i,[text,highlighted,hasElement,highlightedExcerpt,excerpt]] of list.entries()){
    assert.equal(text,prefix+i+' '+sample+' <b>literal</b>');assert.equal(hasElement,false)
    assert.deepEqual(highlighted,marks);assert.deepEqual(highlightedExcerpt,marks)
    assert.equal(excerpt,sample+' excerpt')
   }
  }
  const counts=()=>page.evaluate(()=>Object.values(window.highlightCounts))
  await page.goto(origin+'/student/help')
  await check(24,'Default ',[]); assert.deepEqual(await counts(),[0,0,0,0,0])
  await field.fill(first);await check(24,'Search ',['A.B','r&d','c++','[X]'])
  const typed=await counts()
  if(mode==='after')assert.deepEqual(typed,[1,1,1,1,0]);else typed.slice(0,4).forEach(n=>assert.ok(n>=48))
  await page.locator('#articles').getByRole('button',{name:'Latest',exact:true}).click()
  await check(24,'Latest ',['A.B','r&d','c++','[X]']); const sorted=await counts()
  if(mode==='after')assert.deepEqual(sorted,typed);else sorted.slice(0,4).forEach((n,i)=>assert.ok(n>=typed[i]+48))
  await field.fill(second);await check(7,'Latest ',['Ωmega','ΩMEGA']);const replaced=await counts()
  assert.equal(replaced[4]>=14,mode==='before');if(mode==='after')assert.equal(replaced[4],1)
  await page.locator('#articles').getByRole('button',{name:'Fixture category',exact:true}).click()
  await page.getByText('No matching help content yet',{exact:true}).waitFor()
  await page.locator('#articles').getByRole('button',{name:'All',exact:true}).click()
  await check(7,'Latest ',['Ωmega','ΩMEGA'])
  await field.fill('');await check(24,'Default ',[])
  await field.fill(second);await check(7,'Latest ',['Ωmega','ΩMEGA'])
  const final=await counts()
  if(mode==='after')assert.deepEqual(final,[1,1,1,1,2])
  assert.deepEqual(searches,[
   {q:'',sort:'hot',category:''},{q:first,sort:'hot',category:''},{q:first,sort:'latest',category:''},
   {q:second,sort:'latest',category:''},{q:second,sort:'latest',category:'1'},{q:second,sort:'latest',category:''},
   {q:'',sort:'latest',category:''},{q:second,sort:'latest',category:''}
  ])
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log(JSON.stringify({mode,typed,sorted,replaced,final,articleGETs:searches.length,writes,errors}))
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
