// Synthetic list requests only. Choose two ordinary notification types via the page's own controls.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [distArg, expectation] = process.argv.slice(2)
assert(['before', 'after'].includes(expectation))
const before = expectation === 'before', dist = path.resolve(distArg), origin = 'http://127.0.0.1:39216'
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }

async function scenario(browser, mode) {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion:'reduce' })
  const list = [], errors = [], writes = []
  let activeFailure = true
  const gates = Object.fromEntries(['system','course'].map(k => [k, { arrived:defer(), release:defer() }]))
  const main = page.locator('.notification-center')
  try {
    await page.addInitScript(() => {
      localStorage.setItem('locale','zh-CN'); localStorage.setItem('token','fixture-only')
      window.EventSource = class { addEventListener() {} close() {} }
    })
    page.on('pageerror', e => errors.push(e.message))
    await page.routeWebSocket('**/*', ws => ws.close())
    await page.route('**/*', async route => {
      const req = route.request(), u = new URL(req.url()), p = u.pathname
      if (req.method() !== 'GET') { writes.push(req.method()+' '+p); return route.abort() }
      if (u.origin !== origin) return route.abort()
      if (!p.startsWith('/api/')) {
        const f = path.resolve(dist,path.extname(p) ? '.'+p : 'index.html')
        return f.startsWith(dist + path.sep) ? route.fulfill({path:f}).catch(()=>route.abort()) : route.abort()
      }
      let data = {}
      if (p === '/api/users/profile') data = { id: '21', username:'Fixture Student', role:'STUDENT' }
      else if (p === '/api/notifications/my') {
        const type = u.searchParams.get('type') || 'all', pg = Number(u.searchParams.get('page'))
        list.push(type + ':' + pg)
        if (gates[type]) { gates[type].arrived.resolve(); await gates[type].release.promise }
        if (type === 'system' && mode === 'page-and-retry' && activeFailure) { activeFailure = false; return route.fulfill({ status:503, json:{code:503,message:'Synthetic current error'} }) }
        if (type === 'system' && mode === 'old-failure') return route.fulfill({ status:503,json:{code:503,message:'Synthetic unavailable'} })
        const total = type === 'system' ? 31 : 1, size = Number(u.searchParams.get('size'))
        const items = Array.from({length:Math.min(size,Math.max(0,total - (pg-1)*size))},(_,i)=>({
          id:String(300+i), title:'Fixture '+type, content:type+' item '+((pg-1)*size+i+1), type:type==='all'?'system':type,
          priority:'normal',isRead:true,createdAt:'2026-01-01T10:00:00Z'
        }))
        data = { page:pg,size,total,totalPages:Math.ceil(total/size),items }
      } else if (p.endsWith('/unread/count')) data = {unreadCount:0}
      return route.fulfill({json:{code:200,data}})
    })
    await page.goto(origin+'/student/notifications',{waitUntil:'domcontentloaded'})
    const rows = main.locator('.notification-content'), type = main.locator('.notification-header .ui-pill--select').first()
    await rows.filter({hasText:'all item 1'}).first().waitFor()
    const pick = async (label,key) => {
      await type.click(); await page.locator('.ui-popover-menu').getByRole('button',{name:label,exact:true}).click()
      await Promise.race([gates[key].arrived.promise, page.waitForTimeout(3000).then(()=>{ throw Error('request missing: '+key) })])
    }
    const done = async key => {
      const finished = page.waitForEvent('requestfinished',req=>new URL(req.url()).searchParams.get('type')===key)
      gates[key].release.resolve(); await finished
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    }
    const refresh = main.getByRole('button',{name:'刷新',exact:true})
    if (mode === 'page-and-retry') {
      await pick('系统','system'); await done('system')
      assert.equal(await rows.count(),0); assert.equal(await refresh.isEnabled(),true)
      await refresh.click(); await rows.filter({hasText:/^system item 1$/}).waitFor()
      await main.locator('button.pg-btn').nth(2).click()
      await rows.filter({hasText:/^system item 21$/}).waitFor()
      assert.equal(await rows.count(),11); assert.equal(await main.locator('.pg-current').innerText(),'2')
      assert.deepEqual(list.filter(x=>!x.startsWith('all:')),['system:1','system:1','system:2'])
      assert.deepEqual(errors,[]); assert.deepEqual(writes,[])
      console.log('PASS '+mode, JSON.stringify({requests:list,rows:await rows.count(),page:2,writes:0,pageErrors:0}))
      return
    }
    await pick('系统','system'); await pick('课程','course')
    if (mode !== 'latest-first') {
      await done('system')
      assert.equal(await refresh.isDisabled(),!before)
      if (mode==='older-first') assert.equal(await rows.count(),before?20:0)
      await done('course')
    } else {
      await done('course'); await rows.filter({hasText:'course item 1'}).waitFor()
      await done('system')
    }
    const wrong = mode==='latest-first' && before
    assert.equal(await type.innerText(),'课程')
    assert.equal(await rows.first().innerText(),wrong?'system item 1':'course item 1')
    assert.equal(await rows.count(),wrong?20:1)
    const pager = main.locator('.pg-current').locator('..'); assert.equal((await pager.innerText()).replace(/\s/g,''),wrong?'1/2':'1/1')
    assert.equal(await refresh.isEnabled(),true)
    assert.ok(list.includes('all:1')); assert.deepEqual(list.filter(x=>x!=='all:1'),['system:1','course:1'])
    assert.deepEqual(writes,[]); assert.deepEqual(errors,[])
    console.log('PASS '+mode,JSON.stringify({requests:list,visible:await rows.first().innerText(),pages:await pager.innerText(),writes:writes.length,pageErrors:errors.length}))
  } finally {
    Object.values(gates).forEach(g=>g.release.resolve())
    await page.close()
  }
}

;(async()=>{
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try { for (const mode of (process.argv.includes('--smoke')?['latest-first']:['latest-first','older-first','old-failure','page-and-retry'])) await scenario(browser,mode) }
  finally { await browser.close() }
})().catch(e=>{console.error(e);process.exitCode=1})
