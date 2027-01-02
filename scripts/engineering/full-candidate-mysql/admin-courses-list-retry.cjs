// Isolated Chromium: node admin-courses-list-retry.cjs <dist> before|after [--smoke]
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), baseline = process.argv[3] === 'before'
assert(['before','after'].includes(process.argv[3]))
const origin = 'http://127.0.0.1:39857'
const gate = () => {let release;return {wait:new Promise(r=>release=r),open:()=>release()}}
async function main() {
  const exe = process.env.CHROMIUM_EXECUTABLE
  const pkg = !exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch(exe ? {executablePath:exe,headless:true} : {executablePath:await pkg.executablePath(),args:pkg.args,headless:true})
  try {
    for (const mode of process.argv.includes('--smoke') ? ['filtered'] : ['filtered','initial','kpi']) {
      const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}})
      page.setDefaultTimeout(10000)
      const requests=[], errors=[], writes=[], sent=gate(), held=gate()
      let docs=0, attempts=0
      const title = (q,st,diff,size,pg) => [q||'Initial',st||'All',diff||'Any',size,pg].join(':')
      try {
        await page.addInitScript(()=>{ localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class {addEventListener(){} close(){}} })
        page.on('pageerror',e=>errors.push(e.message))
        await page.routeWebSocket('**/*',ws=>ws.close())
        await page.route('**/*',async route=>{
          const req=route.request(), u=new URL(req.url()), p=u.pathname, params=u.searchParams
          if(req.method()!=='GET'){writes.push(req.method());return route.abort()}
          if(u.origin!==origin)return route.abort()
          if(req.isNavigationRequest() && req.frame()===page.mainFrame())docs++
          if(!p.startsWith('/api/')){
            const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
            return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
          }
          const ok=data=>route.fulfill({json:{code:200,data}})
          const fail=()=>route.fulfill({status:503,json:{message:'fixture unavailable'}})
          if(p==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'FixtureAdmin'})
          if(p!=='/api/admin/courses')return ok(/unread.*count/i.test(p)?0:[])
          const size=Number(params.get('size')), pg=Number(params.get('page')), q=params.get('query')||'', st=params.get('status')||'', diff=params.get('difficulty')||''
          const key=title(q,st,diff,size,pg)
          requests.push(key)
          if(mode==='kpi' && size===1 && st==='published')return fail()
          if(mode==='initial' && size===20 && ++attempts===1)return fail()
          if(mode==='filtered' && key==='Robotics:published:intermediate:10:2'){
            attempts++
            if(attempts===2){sent.open();await held.wait}
            if(attempts<=2)return fail()
          }
          const total=({draft:3,published:25,archived:4})[st]||32, start=(pg-1)*size
          return ok({page:pg,size,total,totalPages:Math.ceil(total/size),items:Array.from({length:Math.min(size,total-start)},(_,i)=>({id:start+i+1,title:key+'#'+(start+i+1),status:st||'published',difficulty:diff||'beginner',teacherName:'Fixture'}))})
        })
        await page.goto(origin+'/admin/courses',{waitUntil:'domcontentloaded'})
        const root=page.locator('main'), alert=root.getByRole('alert'), retry=alert.getByRole('button',{name:'重试',exact:true})
        const row=t=>root.getByRole('row').getByText(t,{exact:true}).waitFor()
        const choose=async(n,i)=>{await root.locator('button.ui-pill--select').nth(n).click();await page.locator('.ui-popover-menu button').nth(i).click()}
        if(mode==='filtered'){
          await row('Initial:All:Any:20:1#1')
          await root.getByPlaceholder('搜索',{exact:true}).fill('Robotics')
          await row('Robotics:All:Any:20:1#1')
          await choose(0,2);await row('Robotics:published:Any:20:1#1')
          await choose(1,2);await row('Robotics:published:intermediate:20:1#1')
          await choose(2,0);await row('Robotics:published:intermediate:10:1#1')
          await root.locator('.pg-btn').nth(2).click()
        }
        if(mode==='kpi'){
          await row('Initial:All:Any:20:1#1')
          await root.locator('.glass-interactive .text-3xl').filter({hasText:/^-$/}).waitFor()
          assert.equal(await alert.count(),0)
        }else{
          await alert.waitFor()
          assert.equal(attempts,1)
          if(baseline)assert.equal(await retry.count(),0)
          else {
            const oldLength=requests.length
            await retry.click()
            if(mode==='filtered'){
              await Promise.race([sent.wait,page.waitForTimeout(9000).then(()=>{throw Error('retry did not issue held read')})])
              await alert.waitFor({state:'detached'})
              assert.equal(await retry.count(),0)
              held.open();await retry.waitFor();await retry.click()
              await row('Robotics:published:intermediate:10:2#11')
              assert.equal(await root.locator('.pg-current').innerText(),'2')
              assert.equal(await root.getByPlaceholder('搜索',{exact:true}).inputValue(),'Robotics')
              assert.equal(await root.locator('tbody tr').count(),10)
              assert.deepEqual(requests.slice(oldLength).filter(s=>!s.includes(':1:1')),Array(2).fill('Robotics:published:intermediate:10:2'))
            }else await row('Initial:All:Any:20:1#1')
            assert.equal(attempts,mode==='filtered'?3:2)
            assert.equal(await alert.count(),0)
          }
        }
        assert.equal(docs,1);assert.equal(new URL(page.url()).pathname,'/admin/courses')
        assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
        console.log('PASS',mode,JSON.stringify({attempts,docs}))
      }finally{held.open();await page.close()}
    }
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
