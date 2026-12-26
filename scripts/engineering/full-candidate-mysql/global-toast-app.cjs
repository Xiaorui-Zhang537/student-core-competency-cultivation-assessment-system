// Full built SPA, real slot markup, close button and CSS transitions. No server/data.
const assert=require('node:assert/strict'), path=require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist=path.resolve(process.argv[2]), origin='http://127.0.0.1:31920'
async function main(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try {
    const p=await browser.newPage({serviceWorkers:'block'}), writes=[], errors=[], api=[]
    p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(7000)
    await p.route('**/*',route=>{
      const u=new URL(route.request().url())
      if(route.request().method()!=='GET'){writes.push(u.pathname);return route.abort()}
      if(u.origin!==origin)return route.abort()
      if(u.pathname.startsWith('/api/')){api.push(u.pathname);return route.abort()}
      const f=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html')
      return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
    })
    await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('backgroundLight','none')})
    await p.goto(origin+'/auth/forgot-password',{waitUntil:'domcontentloaded'})
    await p.waitForFunction(()=>!!document.querySelector('[data-v-app]')?.__vue_app__?.config.globalProperties.$pinia?._s.get('ui'))
    await p.evaluate(()=>{const store=document.querySelector('[data-v-app]').__vue_app__.config.globalProperties.$pinia._s.get('ui')
      window.addFixture=(title,timeout=0)=>store.showNotification({type:'info',title,message:'fixture',timeout})})
    const cards=p.locator('.toast-card'), card=t=>cards.filter({hasText:t})
    await p.evaluate(()=>addFixture('Persistent A'));await card('Persistent A').waitFor()
    await p.evaluate(()=>window.original=document.querySelector('.toast-card'))
    await p.evaluate(()=>addFixture('Dismiss B'));await card('Dismiss B').waitFor()
    await card('Dismiss B').getByRole('button').click();await card('Dismiss B').waitFor({state:'detached'})
    assert.equal(await cards.count(),1)
    assert(await p.evaluate(()=>document.querySelector('.toast-card')===window.original))
    await p.evaluate(()=>addFixture('Expires C',750));await card('Expires C').waitFor()
    await card('Expires C').waitFor({state:'detached'});assert.equal(await cards.count(),1)
    await p.evaluate(()=>window.dispatchEvent(new Event('online')))
    await p.waitForFunction(()=>document.querySelectorAll('.toast-card').length===2)
    await card('Persistent A').getByRole('button').click();await card('Persistent A').waitFor({state:'detached'})
    await p.waitForFunction(()=>!document.querySelector('.toast-card'))
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(api,[])
    console.log('PASS App toast slot, stable node, manual close, expiry alongside surviving toast, online event, animated removal, empty queue; no writes, API or errors')
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
