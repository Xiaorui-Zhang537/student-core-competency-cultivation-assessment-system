// Usage: node grading-history-score.cjs <production-dist> [--before] [--smoke]
// Synthetic GET-only teacher route. Counts only fixture row JSON; does not instrument the application.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2])
const before = process.argv.includes('--before')
const origin = 'http://127.0.0.1:39702'
const history = '/api/ai/grade/history'
const marked = (tag, data) => JSON.stringify({scoreProbe:tag,...data})
function fixture(replace) {
  const dims = ['moral','attitude','ability','strategy'].map((dimension,i)=>({dimension,sub_criteria:[{id:(i+1)+'A',score:4}]}))
  return [
    ['number',{finalScore:3.5,rawJson:marked('direct',{overall:{final_score:1}})},'3.5','70%'],
    ['zero',{finalScore:0,rawJson:marked('zero',{overall:{final_score:5}})},'0.0','0%'],
    ['nested',{finalScore:null,rawJson:marked('nested',{overall:{final_score:replace?2.5:4.5}})},replace?'2.5':'4.5',replace?'50%':'90%'],
    ['string',{finalScore:'4.9',rawJson:marked('string',{final_score:'2.5'})},'2.5','50%'],
    ['missing',{},'0.0','0%'],
    ['malformed',{rawJson:'{"scoreProbe":"malformed",invalid}'},'-',null],
    ['legacy',{rawJson:marked('legacy',{evaluation_result:dims})},'4.0','80%'],
    ['fenced',{rawJson:'```json\n'+marked('fenced',{overall:{final_score:1.5}})+'\n```'},'1.5','30%'],
    ['invalid-score',{rawJson:marked('invalid-score',{overall:{final_score:'oops'}})},'0.0','0%'],
  ].map(([name,payload,score,width],i)=>({row:{id:30+i,fileName:name+(replace?'-new':''),...payload},score,width}))
}
;(async()=>{
 const executable=process.env.CHROMIUM_EXECUTABLE
 const bin=!executable && (await import(require.resolve('@sparticuz/chromium'))).default
 const browser=await chromium.launch(executable?{executablePath:executable,args:['--no-sandbox'],headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
 try {
  const page=await browser.newPage({viewport:{width:1440,height:1050},serviceWorkers:'block'})
  await page.emulateMedia({reducedMotion:'reduce'})
  const errors=[],blocked=[],queries=[],details=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
    localStorage.setItem('token','synthetic');localStorage.setItem('locale','zh-CN')
    window.EventSource=class{static OPEN=1;readyState=1;addEventListener(){}removeEventListener(){}close(){this.readyState=2}}
    window.scoreCounts={}
    const native=JSON.parse
    JSON.parse=function(s,...args){
      const m=typeof s==='string' && /^\{"scoreProbe":"([^"]+)"/.exec(s)
      if(m)window.scoreCounts[m[1]]=(window.scoreCounts[m[1]]||0)+1
      return native.call(this,s,...args)
    }
  })
  await page.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url()),s=u.pathname
    if (u.origin!==origin) return r.abort()
    if (!s.startsWith('/api/')) return r.fulfill({path:path.join(dist,path.extname(s)?s:'index.html')}).catch(()=>r.abort())
    const ok=data=>r.fulfill({json:{code:200,data}})
    if(req.method()!=='GET'){blocked.push(req.method()+' '+s);return r.abort()}
    if(s===history){const q=u.searchParams.get('q')||'';queries.push(q);const rows=fixture(q==='new').map(x=>x.row);return ok(q==='new'?{total:rows.length,list:rows}:{total:rows.length,items:rows})}
    if(s===history+'/32'){details.push(s);return ok({id:32,fileName:'detail-only',rawJson:JSON.stringify({overall:{final_score:3.25,holistic_feedback:'Synthetic detail feedback'}})})}
    if(s.startsWith('/api/ai/grade/')){blocked.push(s);return r.abort()}
    if(s==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Fixture'})
    if(/\/api\/(?:chat\/conversations\/my|notifications\/my|chat\/messages)$/.test(s))return ok({items:[],total:0})
    return ok(/unread.*count/.test(s)?0:[])
  })
  const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const counts=()=>page.evaluate(()=>({...window.scoreCounts}))
  const btn=name=>page.getByRole('button',{name,exact:true})
  async function verify(replace){
    const expected=fixture(replace)
    await page.getByText(expected[2].row.fileName,{exact:true}).waitFor();await frame()
    assert.deepEqual(await page.locator('tbody tr').evaluateAll(rows=>rows.map(tr=>{
      const cells=tr.querySelectorAll('td'),score=cells[2]
      return [cells[0].textContent.trim(),score.textContent.trim(),score.querySelector('[data-gradient]')?.style.width??null]
    })),expected.map(x=>[x.row.fileName,x.score,x.width]))
  }
  await page.goto(origin+'/teacher/ai-grading/history');await verify(false)
  const initial=await counts()
  function checkSnapshot(c){
    assert.deepEqual(Object.keys(c).sort(),['nested','string','malformed','legacy','fenced','invalid-score'].sort())
    const n=c.malformed;assert.ok(before?n>=1:n===1)
    for(const k of ['nested','string','legacy','fenced','invalid-score'])assert.equal(c[k],before?3*n:1,k)
  }
  checkSnapshot(initial)
  const input=page.locator('.search-wrap input:visible').last()
  await input.fill('new');await frame()
  await page.locator('tbody tr').nth(2).getByRole('button').last().click()
  await btn('取消').waitFor();await frame()
  const rerender=await counts()
  await btn('取消').click();await frame()
  if(before){assert.ok(rerender.nested>initial.nested);checkSnapshot(rerender)}
  else assert.deepEqual(rerender,initial)
  await btn('搜索').click();await verify(true)
  const replaced=await counts()
  if(before)assert.ok(replaced.nested>rerender.nested)
  else for(const k of Object.keys(initial))assert.equal(replaced[k],2,k)
  if(!process.argv.includes('--smoke')){
    await page.locator('tbody tr').nth(2).getByRole('button').first().click()
    await page.getByText(/Synthetic detail feedback/).waitFor()
    assert.match(await page.locator('[data-export-root]').innerText(),/3\.25/)
    const dl=page.waitForEvent('download')
    await page.locator('button').filter({hasText:/导出文本|导出 TXT|导出为文本/i}).last().click({timeout:5000})
    const download=await dl
    assert.equal(download.suggestedFilename(),'detail-only.txt')
    const content=await fs.readFile(await download.path(),'utf8')
    assert.match(content,/文件: detail-only\n总体评分: 3.25\/5\n总体评价: Synthetic detail feedback/)
    await btn('关闭').last().click()
    await page.locator('tbody tr').nth(2).getByRole('button').last().click()
    await btn('取消').click();await verify(true)
    assert.deepEqual(details,[history+'/32'])
    if(!before)assert.deepEqual(await counts(),replaced)
  }
  assert.deepEqual(queries,['','new']);assert.deepEqual(blocked,[]);assert.deepEqual(errors,[])
  console.log(JSON.stringify({before,initial,rerender,replaced,details,queries,unexpected:blocked,pageErrors:errors}))
 } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
