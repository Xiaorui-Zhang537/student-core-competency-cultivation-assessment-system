// Exercise the built notification detail page and header bell with synthetic reads only.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [distArg, version] = process.argv.slice(2)
assert(['before', 'after', 'inherited-current'].includes(version))
const inherited = version === 'inherited-current'
const before = version === 'before' || inherited
const dist = path.resolve(distArg), origin = 'http://127.0.0.1:39394'
const row = id => ({ id, title:'Fixture '+id, content:'Body '+id, type:'system', priority:'normal', isRead:true, createdAt:'2026-01-02T10:00:00Z' })
function gate() {
  let release
  const wait = new Promise(r => { release = r })
  return { wait, release }
}
async function scenario(browser, mode, role='student') {
  const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1440,height:1000}})
  page.setDefaultTimeout(12000)
  let releaseA = gate(), releaseB = gate(), releaseList = gate(), countA = 0, countB = 0
  const all=[], detail=[], writes=[], errors=[]
  try {
    await page.addInitScript(() => {
      localStorage.setItem('locale','en-US')
      localStorage.setItem('token','fixture-only')
      window.EventSource = class { addEventListener(){} close(){} }
    })
    page.on('pageerror',e=>errors.push(e.message))
    await page.routeWebSocket('**/*', ws=>ws.close())
    await page.route('**/*', async r=>{
      const u = new URL(r.request().url()), p=u.pathname
      if (r.request().method()!=='GET') { writes.push(r.request().method()+' '+p); return r.abort() }
      if (u.origin!==origin) return r.abort()
      if (!p.startsWith('/api/')) {
        const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
        return file.startsWith(dist+path.sep)?r.fulfill({path:file}).catch(()=>r.abort()):r.abort()
      }
      all.push(p+u.search)
      let data={}
      const unavailable=()=>r.fulfill({status:503,json:{code:503,message:'Synthetic detail unavailable'}})
      if (p==='/api/users/profile') data={id:21,username:'Fixture',role:role.toUpperCase()}
      else if (p==='/api/notifications/unread/count') data={unreadCount:0}
      else if (p==='/api/notifications/my') {
        if (mode==='list-pending') await releaseList.wait
        data={items:[row('201'),row('202')],page:1,size:20,total:2,totalPages:1}
      } else if (/^\/api\/notifications\/(201|202)$/.test(p)) {
        const id=p.split('/').pop(); detail.push(id)
        const ordinal=id==='201'?countA+1:countB+1
        if (id==='201') {
          ++countA
          if (['late-success','late-failure','old-first','aba'].includes(mode) && countA===1) await releaseA.wait
          if (mode==='late-failure') return unavailable()
        } else {
          ++countB
          if (mode==='old-first') await releaseB.wait
          if (mode==='recover' && countB<=2) return unavailable()
        }
        data=row(id)
        if (id==='201' && mode==='aba') data.title += ' v'+ordinal
      }
      return r.fulfill({json:{code:200,data}})
    })
    const detailURL=id=>origin+'/'+role+'/notifications/'+id
    const req = suffix => page.waitForRequest(r=>new URL(r.url()).pathname==='/api/notifications/'+suffix)
    const finished = suffix => page.waitForEvent('requestfinished',r=>new URL(r.url()).pathname==='/api/notifications/'+suffix)
    const title=id=>page.getByRole('heading',{name:'Fixture '+id,exact:true})
    const bell=page.locator('.notification-bell button').first()
    const busy=page.getByText('Loading...', {exact:true}).filter({visible:true})
    const retry=page.getByRole('button',{name:'Retry',exact:true})
    const a=req('201')
    await page.goto(detailURL('201'),{waitUntil:'domcontentloaded'})
    await a
    if (!['late-success','late-failure','old-first','aba'].includes(mode)) await title('201').waitFor()
    const listArrival=req('my'); await bell.click(); await listArrival
    if (mode==='list-pending') {
      if (before) await title('201').waitFor({state:'hidden'})
      else assert.equal(await title('201').isVisible(),true)
      releaseList.release()
    }
    const entry=page.locator('.notification-dropdown .notification-item').filter({hasText:'Body 202'})
    await entry.waitFor()
    const b=req('202'); await entry.click(); await b
    await page.waitForURL(detailURL('202'))
    if (mode==='recover') {
      if (before) {
        await title('201').waitFor()
        assert.equal(await retry.count(),0)
      } else {
        await retry.waitFor(); assert.equal(await title('201').count(),0)
        const beforeRetry=all.filter(p=>!p.includes('/unread/count'))
        const twice=finished('202'); await retry.click(); await twice; await retry.waitFor()
        await retry.click(); await title('202').waitFor()
        assert.deepEqual(all.filter(p=>!p.includes('/unread/count')).slice(beforeRetry.length),['/api/notifications/202','/api/notifications/202'])
      }
    } else if (mode==='aba') {
      await title('202').waitFor()
      const reopened=req('my'); await bell.click(); await reopened
      const secondA=req('201')
      await page.locator('.notification-dropdown .notification-item').filter({hasText:'Body 201'}).click()
      await secondA; await title('201 v2').waitFor()
      const oldA=finished('201'); releaseA.release(); await oldA
      await page.waitForFunction(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))),null,{timeout:5000})
      assert.equal(await title(before?'201 v1':'201 v2').isVisible(),true)
    } else {
      if (mode==='old-first') {
        const done=finished('201'); releaseA.release(); await done
        if (before) await title('201').waitFor()
        else { await busy.first().waitFor(); assert.equal(await title('201').count(),0) }
        releaseB.release()
      }
      await title('202').waitFor()
      if (mode==='late-success' || mode==='late-failure') {
        const done=finished('201'); releaseA.release(); await done
        if (before && mode==='late-success') await title('201').waitFor()
        else {
          // Wait for completed network handlers and Vue's render before inspecting the title.
          await page.waitForFunction(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))),null,{timeout:5000})
          assert.equal(await title('202').isVisible(),true)
          assert.equal(await retry.count(),0)
        }
      }
    }
    assert.deepEqual(detail,mode==='aba'?['201','202','201']:mode==='recover'&&!before?['201','202','202','202']:['201','202'])
    assert.deepEqual(writes,[])
    assert.deepEqual(errors,[])
    if (inherited) {
      // Characterize an unresolved, separately protected detail-read defect; never substitute
      // this for the positive latest-selection suite or for the true fixed-view 'after' contract.
      assert.ok(['late-success','recover'].includes(mode))
      assert.equal(page.url(),detailURL('202'))
      assert.equal(await title('201').isVisible(),true)
      assert.equal(await title('202').count(),0)
      assert.equal(await page.locator('.max-w-3xl').getByText('Body 201',{exact:true}).isVisible(),true)
      assert.equal(await retry.count(),0)
      console.log('INHERITED_DETAIL',JSON.stringify({mode,path:new URL(page.url()).pathname,detail:[...detail],title:'Fixture 201',body:'Body 201',retry:0,writes:writes.length,pageErrors:errors.length}))
    }
    console.log('PASS',version,role,mode,JSON.stringify({detail,reads:all.length,displayed:await page.locator('h2').allTextContents(),writes:writes.length,pageErrors:errors.length}))
  } finally {
    releaseA.release(); releaseB.release(); releaseList.release()
    await page.close()
  }
}
;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try {
    const cases=(inherited || process.argv.includes('--smoke'))?[['late-success'],['recover']]:[['late-success'],['aba'],['late-failure'],['old-first'],['recover'],['list-pending'],['recover','teacher'],['normal','admin']]
    for(const [mode,role] of cases) await scenario(browser,mode,role)
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
