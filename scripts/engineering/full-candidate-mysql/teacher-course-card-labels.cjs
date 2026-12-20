// Teacher's own synthetic course cards. All requests are intercepted; no course changes.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist=path.resolve(process.argv[2]), origin='http://127.0.0.1:39823'
const samples=[
  ['DRAFT','programming','beginner,practice',['草稿','编程开发','入门','实战'],['Draft','Programming','Beginner','Practical']],
  ['published','engineering',['EXAMPREP','Unique'],['已发布','工科','考试','Unique'],['Published','Engineering','Exam Prep','Unique']],
  ['ARCHIVED','SCIENCE-COLLEGE',['advanced','exam'],['已归档','理科','高级','考试'],['Archived','Science','Advanced','Exam Prep']],
  ['Odd','OddCat',['My Tag','INTERMEDIATE'],['Odd','OddCat','My Tag','进阶'],['Odd','OddCat','My Tag','Intermediate']],
  ['','other',[],['未知','其他','无'],['Unknown','Other','None']]
]
const rows=Array.from({length:10},(_,i)=>{const [status,category,tags]=samples[i%samples.length];return {id:100+i,teacherId:12,title:'Fixture '+i,status,category,tags}})
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
 try {
  const page=await browser.newPage({viewport:{width:1440,height:1000},serviceWorkers:'block',reducedMotion:'reduce'})
  const lists=[],writes=[],errors=[]
  page.setDefaultTimeout(8000)
  await page.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
  page.on('pageerror',e=>errors.push(e.message))
  await page.routeWebSocket('**/*',ws=>ws.close())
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
   if(p==='/api/courses'){lists.push(Object.fromEntries(u.searchParams));return ok({items:rows,total:10,size:10,page:1,totalPages:1})}
   return ok(/unread.*count/i.test(p)?0:[])
  })
  await page.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'})
  const root=page.locator('main.flex-1'),titles=root.locator('h3').filter({hasText:'Fixture '})
  const verify=async (loc)=>{
   const labelIndex=loc==='zh'?3:4
   await titles.first().waitFor()
   const first=titles.first().locator('xpath=../..')
   await first.getByText(samples[0][labelIndex][0],{exact:true}).waitFor()
   const cards=await titles.evaluateAll(hs=>hs.map(h=>{
    const body=h.parentElement,card=body.parentElement,tagbox=body.querySelector('div.flex.flex-wrap')
    return [h.textContent,card.querySelector('.absolute.top-3').textContent.trim(),body.querySelector('p').textContent.trim(),...[...tagbox.children].map(e=>e.textContent.trim())]
   }))
   for (const [i,entry] of cards.entries()){
    const labels=samples[i%5][labelIndex]
    assert.deepEqual(entry,[rows[i].title,...labels])
   }
   assert.equal(cards.length,10)
   return cards
  }
  const zh=await verify('zh')
  await page.getByRole('button',{name:'中文',exact:true}).click()
  await page.getByRole('button',{name:'English',exact:true}).click()
  await verify('en')
  if(!process.argv.includes('--smoke')){
   await page.getByRole('button',{name:'EN',exact:true}).click()
   await page.getByRole('button',{name:'中文（简体）',exact:true}).click()
   assert.deepEqual(await verify('zh'),zh)
  }
  assert.equal(lists.length,1);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('PASS 10 ordered course cards; known/custom/missing labels; live locale changes',JSON.stringify({lists,writes,errors}))
 } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
