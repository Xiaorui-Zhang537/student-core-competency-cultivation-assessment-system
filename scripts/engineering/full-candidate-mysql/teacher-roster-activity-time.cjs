// Check actual roster rendering, sorting and downloaded CSVs against synthetic reads only.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [bundle, version] = process.argv.slice(2)
assert(['before','after'].includes(version))
const before = version === 'before', dist = path.resolve(bundle)
const base = 'http://127.0.0.1:39581', endpoint = '/api/teachers/analytics/course/51/students'
const now = '2026-12-22T12:00:00.000Z', known = '2026-12-22T19:53:00+08:00'
const data = [{lastActiveAt:known},{lastActiveAt:null},{},{lastActiveAt:''},{lastActiveAt:'invalid-time'}].map((x,i)=>({
  studentId:101+i,studentName:'Fixture '+(101+i),studentNo:'F'+(101+i),progress:25,averageGrade:82,radarArea:10-i,...x
}))
async function main() {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try {
    const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:960}})
    page.setDefaultTimeout(8000)
    // Freeze no-argument Date() reads for deterministic CSV bytes. Keep Date.now
    // advancing: Vue uses it to distinguish bubbling events from newly attached listeners.
    await page.addInitScript(({now})=>{const NativeDate=Date,epoch=NativeDate.parse(now);
      window.Date=class extends NativeDate {constructor(...args){super(...(args.length?args:[epoch]))}static now(){return epoch+performance.now()}}
    },{now})
    await page.addInitScript(()=>{localStorage.setItem('token','synthetic-teacher');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
    const reads=[],writes=[],errors=[]
    await page.routeWebSocket('**/*',w=>w.close());page.on('pageerror',e=>errors.push(e.message))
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
      else if(u.pathname===endpoint){reads.push(Object.fromEntries(u.searchParams));value={items:data,total:data.length,averageGrade:82,averageProgress:25,activeStudents:0}}
      else if(u.pathname.includes('unread/count'))value=0
      return r.fulfill({json:{code:200,data:value}})
    })
    await page.goto(base+'/teacher/courses/51/students',{waitUntil:'domcontentloaded'})
    const row = id => page.locator('tbody tr').filter({has:page.locator('input[value="'+id+'"]')})
    await row(101).waitFor()
    const labels=await Promise.all(data.map(r=>row(r.studentId).locator('td').nth(6).innerText()))
    assert.deepEqual(labels,['7 minutes ago',...Array(3).fill(before?'0 minutes ago':'--'),before?'Invalid Date':'--'])
    await page.getByRole('button',{name:'Sort by radar area',exact:true}).click()
    await Promise.all([page.waitForResponse(r=>r.url().includes(endpoint) && new URL(r.url()).searchParams.get('sortBy')==='lastActive'),
      page.locator('.ui-popover-menu').getByRole('button',{name:'Sort by last active',exact:true}).click()])
    const order=await page.locator('tbody tr input[type=checkbox]').evaluateAll(xs=>xs.map(x=>+x.value))
    assert.deepEqual(order,before?[102,103,104,101,105]:[101,102,103,104,105])
    async function csv(button,filename) {
      const [download]=await Promise.all([page.waitForEvent('download'),button.click()])
      assert.equal(download.suggestedFilename(),filename)
      const stream=await download.createReadStream(), parts=[]
      for await(const part of stream)parts.push(part)
      const [header,...lines]=Buffer.concat(parts).toString('utf8').trimEnd().split('\n').map(line=>line.split(',').map(c=>c.replace(/^"|"$/g,'')))
      assert.equal(header.length,22);assert.deepEqual(header.slice(8,10),['last_active_at','joined_at'])
      return lines.map(cols=>{assert.equal(cols.length,header.length);assert.equal(cols[2],'25');assert.equal(cols[5],'82');return [cols[0],cols[8],cols[9]]})
    }
    // Single-row export via the overflow menu.
    await row(102).locator('td').last().getByRole('button').click()
    const single=await csv(page.locator('.popover-glass').getByRole('button',{name:'Export',exact:true}), 'course_51_student_102.csv')
    assert.deepEqual(single,[['F102',before?now:'',before?now:'']])
    // Selected-row export via the batch menu; no server export or write.
    await page.locator('thead input[type=checkbox]').check()
    const batch=await csv(page.locator('main').getByRole('button',{name:'Export',exact:true}), 'course_51_students_selected.csv')
    assert.deepEqual(batch,data.map(x=>[x.studentNo,x.lastActiveAt||(before?now:''),before?now:'']))
    assert.deepEqual(reads,['radar','lastActive'].map(sortBy=>({page:'1',size:'20',sortBy})))
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log('PASS '+version,JSON.stringify({labels,order,single,batch,reads,writes:writes.length,pageErrors:errors.length}))
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
