// Exercise the built Vue roster against synthetic, server-sorted pages only.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [bundle, version] = process.argv.slice(2)
assert(['before','after'].includes(version))
const before = version === 'before', dist = path.resolve(bundle)
const base = 'http://127.0.0.1:39721'
const endpoint = '/api/teachers/analytics/course/51/students'
const levels = ['inactive','high','low','medium']
const rows = Array.from({length:24}, (_,i) => ({
  studentId:101+i, studentName:'Student '+String(24-i).padStart(2,'0'), studentNo:'F'+i,
  progress:25, averageGrade:82, radarArea:100-i, activityLevel:levels[i%4]
}))
// This order and the stable tie order match the actual server's comparator before pagination.
const activityOrder = ['high','medium','low','inactive'].flatMap(level=>rows.filter(x=>x.activityLevel===level))
const nameOrder = a => [...a].sort((x,y)=>x.studentName.localeCompare(y.studentName))
const ids = a => a.map(x=>x.studentId)
async function main() {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try {
    const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:960}})
    page.setDefaultTimeout(8000)
    await page.addInitScript(()=>{localStorage.setItem('token','synthetic-teacher');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
    await page.addInitScript(()=>{
      window.__activityNameComparisons=0
      const original=String.prototype.localeCompare
      String.prototype.localeCompare=function(other,...rest){
        if (/^Student \d{2}$/.test(String(this)) && /^Student \d{2}$/.test(other)) window.__activityNameComparisons++
        return original.call(this,other,...rest)
      }
    })
    const reads=[],writes=[],errors=[], observed={}
    let release
    const held = new Promise(r=>{release=r})
    await page.routeWebSocket('**/*',w=>w.close())
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url())
      if(r.request().method()!=='GET'){writes.push(r.request().method()+' '+u.pathname);return r.abort()}
      if(u.origin!==base)return r.abort()
      if(!u.pathname.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html')
        return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
      }
      let value=[]
      if(u.pathname==='/api/users/profile')value={id:31,username:'Fixture',role:'TEACHER'}
      else if(u.pathname==='/api/courses/51')value={id:51,title:'Fixture course'}
      else if(u.pathname===endpoint){
        const query=Object.fromEntries(u.searchParams);reads.push(query)
        if(query.sortBy==='activity' && query.page==='1')await held
        const sorted=query.sortBy==='activity'?activityOrder:query.sortBy==='name'?nameOrder(rows):rows
        value={items:sorted.slice((+query.page-1)*+query.size,+query.page * +query.size),total:rows.length}
      } else if(u.pathname.includes('unread/count'))value=0
      return r.fulfill({json:{code:200,data:value}})
    })
    async function check(key,expected) {
      const order=ids(expected)
      await page.waitForFunction(xs=>JSON.stringify(Array.from(document.querySelectorAll('tbody tr input[type=checkbox]'),x=>+x.value))===JSON.stringify(xs),order,{timeout:5000})
      observed[key]=order
    }
    const by = label => page.getByRole('button',{name:'Sort by '+label,exact:true})
    const choose = label => page.locator('.ui-popover-menu').getByRole('button',{name:'Sort by '+label,exact:true}).click()
    await page.goto(base+'/teacher/courses/51/students',{waitUntil:'domcontentloaded'})
    await check('initialRadar',rows.slice(0,20))
    const initialComparisons=await page.evaluate(()=>window.__activityNameComparisons)
    await by('radar area').click()
    const firstRequest=page.waitForRequest(r=>r.url().includes(endpoint) && new URL(r.url()).searchParams.get('sortBy')==='activity')
    await choose('activity');await firstRequest
    const firstRadar=rows.slice(0,20)
    await check('heldRefresh',before?nameOrder(firstRadar):firstRadar)
    release()
    const activityPage=page=>activityOrder.slice((page-1)*20,page*20)
    await check('activityPage1',before?nameOrder(activityPage(1)):activityPage(1))
    await page.locator('button.pg-btn').nth(2).click()
    await check('activityPage2Ties',before?nameOrder(activityPage(2)):activityPage(2))
    const activityNameComparisons=(await page.evaluate(()=>window.__activityNameComparisons))-initialComparisons
    assert(before?activityNameComparisons>0:activityNameComparisons===0)
    await by('activity').click();await choose('name')
    await check('nameBackOnPage1',nameOrder(rows).slice(0,20))
    await by('name').click();await choose('radar area')
    await check('radarBackOnPage1',rows.slice(0,20))
    assert.deepEqual(reads,[['1','radar'],['1','activity'],['2','activity'],['1','name'],['1','radar']].map(([page,sortBy])=>({page,size:'20',sortBy})))
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log('PASS '+version,JSON.stringify({observed,activityNameComparisons,reads,writes,pageErrors:errors}))
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
