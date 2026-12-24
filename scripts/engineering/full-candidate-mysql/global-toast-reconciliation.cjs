// Real AnimatedList + UI Pinia store; all data is synthetic, all network routes intercepted.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { createRequire } = require('node:module')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const root = path.resolve(process.argv[2]), mode = process.argv[3], before = mode === 'before'
assert(['before', 'after'].includes(mode))

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'toast-probe-'))
  let browser
  try {
    const from = createRequire(path.join(root,'package.json')), entry = path.join(dir,'entry.js')
    await fs.writeFile(entry, `
import {createApp,h,ref,nextTick} from 'vue'
import {createPinia} from 'pinia'
import List from '@/components/ui/AnimatedList.vue'
import {useUIStore} from '@/stores/ui'
const store = useUIStore(createPinia()), mounted=ref(true), reverse=ref(true)
const start=window.setInterval, stop=window.clearInterval, active=new Set()
window.setInterval=function(fn,ms,...args){const id=start.call(window,fn,ms,...args);if(ms===40)active.add(id);return id}
window.clearInterval=function(id){active.delete(id);return stop.call(window,id)}
createApp({setup(){return ()=>mounted.value ? h(List,{items:store.notifications,delay:40,reverse:reverse.value},{
 item:({item})=>h('button',{'data-id':item.id,onClick:()=>store.removeNotification(item.id)},item.title)
}):null}}).mount('#app')
window.fx={
 add:(title,timeout=0)=>store.showNotification({title,message:'fixture',type:'info',timeout}),
 ids:()=>store.notifications.map(n=>n.title), clear:store.clearNotifications,
 edit:(t)=>{store.notifications[0].title=t}, mount:(x)=>{mounted.value=x},
 reverse:(x)=>{reverse.value=x}, active:()=>active.size, tick:nextTick
}
`)
    const output = await from('vite').build({configFile:false,root:dir,logLevel:'error',
      define:{'process.env.NODE_ENV':'"production"'},plugins:[from('@vitejs/plugin-vue')()],
      resolve:{alias:{'@':path.join(root,'src'),vue:from.resolve('vue/dist/vue.runtime.esm-bundler.js'),pinia:from.resolve('pinia/dist/pinia.mjs')}},
      build:{lib:{entry,name:'ToastProbe',formats:['iife']},write:false,minify:false}})
    const js = output[0].output.find(x=>x.type==='chunk').code
    const bin=process.env.CHROMIUM_PATH ? null : (await import(require.resolve('@sparticuz/chromium'))).default
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || await bin.executablePath(),args:bin?.args || ['--no-sandbox']})
    const page=await browser.newPage({serviceWorkers:'block'}), errors=[], unexpected=[]
    page.on('pageerror',err=>errors.push(err.message))
    await page.route('**/*',r=>{
      if(r.request().url()==='http://127.0.0.1:31919/') return r.fulfill({contentType:'text/html',body:'<div id="app"></div><script src="/test.js"></script>'})
      if(r.request().url()==='http://127.0.0.1:31919/test.js') return r.fulfill({contentType:'text/javascript',body:js})
      unexpected.push(r.request().url());return r.abort()
    })
    await page.clock.install({time:new Date('2026-01-01T00:00:00Z')})
    await page.clock.pauseAt(new Date('2026-01-01T00:00:02Z'))
    await page.goto('http://127.0.0.1:31919/');await page.waitForFunction(()=>!!window.fx,null,{polling:50})
    const act=(fn,arg)=>page.evaluate(fn,arg),advance=ms=>page.clock.runFor(ms)
    const items=()=>page.locator('#app button').allTextContents()
    const add=(title,timeout=0)=>act(([t,ms])=>fx.add(t,ms),[title,timeout])
    const clear=async()=>{await act(()=>fx.clear());await advance(150)}
    await add('A');await advance(100);assert.deepEqual(await items(),['A'])
    await act(()=>{window.first=document.querySelector('#app button')})
    await add('B');await advance(150)
    const append=await items();assert.deepEqual(append,before?['B','A','A']:['B','A'])
    assert(await act(()=>document.querySelector('#app').contains(window.first)))
    await act(()=>document.querySelector('#app button').click());await advance(150)
    const dismiss=await items();assert.deepEqual(dismiss,before?['A','B','A','A']:['A'])
    await add('A');await advance(150);assert.deepEqual(await items(),dismiss) // store dedupe
    await clear();assert.deepEqual(await items(),[])
    await add('lasting');await advance(100);await add('temp',160);await advance(300)
    const expire=await items();assert.deepEqual(await act(()=>fx.ids()),['lasting'])
    assert.deepEqual(expire,before?['lasting','temp','lasting','lasting']:['lasting'])
    await clear();for(let i=1;i<=6;i++){await add('n'+i);await advance(400)}
    const peak=(await items()).length;assert.equal(peak,before?21:6)
    await clear()
    for(let i=0;i<5;i++){await add('stream'+i);await advance(10)}
    const duringBurst=await items();assert.deepEqual(duringBurst,before?[]:['stream0'])
    await advance(300)
    assert.deepEqual(await items(),['stream4','stream3','stream2','stream1','stream0'])
    await clear();await add('queued');await add('drop',20);await advance(130)
    assert.deepEqual(await items(),['queued'])
    await clear();await act(()=>{fx.add('one');fx.add('two');fx.add('three')})
    await advance(45);assert.deepEqual(await items(),['one'])
    await advance(140);assert.deepEqual(await items(),['three','two','one'])
    await act(()=>fx.edit('edited'));await advance(190)
    const edit=await items();assert.deepEqual(edit,before?['three','two','edited','three','two','edited']:['three','two','edited'])
    await clear();await act(()=>{fx.reverse(false);fx.add('one');fx.add('two')});await advance(140)
    assert.deepEqual(await items(),['one','two'])
    await clear();await add('pending');assert.equal(await act(()=>fx.active()),1)
    await act(()=>fx.mount(false));assert.equal(await act(()=>fx.active()),0)
    await advance(250);assert.deepEqual(await items(),[])
    await act(()=>fx.mount(true));await advance(130);assert.deepEqual(await items(),['pending'])
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
    console.log(JSON.stringify({mode,append,dismiss,expire,live:6,peak,duringBurst,edit,backendRequests:0,pageErrors:0}))
  } finally {if(browser)await browser.close();await fs.rm(dir,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1})
