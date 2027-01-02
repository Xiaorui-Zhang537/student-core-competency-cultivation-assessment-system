// Compile the actual picker and exercise 100 lesson rows in a synthetic Chromium page.
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os')
const { createRequire } = require('node:module'), assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const root = path.resolve(process.argv[2]), mode = process.argv[3], before = mode === 'before'
assert(['before', 'after'].includes(mode))

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'multi-select-listeners-'))
  let browser
  try {
    const from = createRequire(path.join(root, 'package.json')), entry = path.join(dir, 'entry.js')
    await fs.writeFile(entry, `
import { createApp, h, ref, nextTick } from 'vue'
import Select from '@/components/ui/filters/GlassMultiSelect.vue'
const rows = ref(100), selected = ref([]), updates = []
window.fixture = { updates, async resize(n) { rows.value = n; await nextTick() } }
const options = [{label:'One',value:'1'}, {label:'Two',value:'two'}, {label:'Off',value:'off',disabled:true}]
createApp({setup: () => () => h('main',{id:'list'},Array.from({length:rows.value},(_,i) =>
  h('section',{key:i,id:'row'+i}, [h(Select,{ label:'Materials '+i, clearText:'Clear', modelValue:selected.value[i] || [], options,
    'onUpdate:modelValue':v=>{ selected.value[i] = v; updates.push([i,[...v]]) }
  })])
))}).mount('#app')
`)
    const bundle = await from('vite').build({
      configFile:false, root:dir, logLevel:'error', plugins:[from('@vitejs/plugin-vue')()],
      define:{'process.env.NODE_ENV':'"production"'},
      resolve:{alias:{'@':path.join(root,'src'), vue:from.resolve('vue/dist/vue.runtime.esm-bundler.js')}},
      build:{lib:{entry,name:'MultiSelectProbe',formats:['iife']},write:false,minify:false}
    })
    const code = bundle[0].output.find(x=>x.type==='chunk').code
    const bin = process.env.CHROMIUM_PATH ? null : (await import(require.resolve('@sparticuz/chromium'))).default
    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || await bin.executablePath(),args:bin?.args || ['--no-sandbox'],headless:true})
    const p = await browser.newPage({serviceWorkers:'block'}), errors = [], unexpected = []
    p.setDefaultTimeout(6000)
    p.on('pageerror', e => errors.push(e.message))
    await p.addInitScript(() => {
      const bindings = [[window,'resize'],[window,'scroll'],[document,'click'],[document,'keydown']]
        .map(([target,type])=>({target,type,handlers:new Map(),calls:0}))
      const add = EventTarget.prototype.addEventListener, remove = EventTarget.prototype.removeEventListener
      const find = (target,type)=>bindings.find(b=>b.target===target && b.type===type)
      EventTarget.prototype.addEventListener = function(type,fn,...opts) {
        const b = find(this,type)
        if (!b) return add.call(this,type,fn,...opts)
        if (!b.handlers.has(fn)) b.handlers.set(fn,function(e){b.calls++;return fn.call(this,e)})
        return add.call(this,type,b.handlers.get(fn),...opts)
      }
      EventTarget.prototype.removeEventListener = function(type,fn,...opts) {
        const b = find(this,type), wrap = b?.handlers.get(fn)
        if (wrap) b.handlers.delete(fn)
        return remove.call(this,type,wrap || fn,...opts)
      }
      window.stats = () => bindings.map(b=>b.handlers.size)
      window.probe = (open = false) => {
        for (const b of bindings) b.calls = 0
        window.dispatchEvent(new Event('resize')); window.dispatchEvent(new Event('scroll'))
        const inside = open ? document.querySelector('#row0 .relative') : document
        inside.dispatchEvent(new MouseEvent('click',{bubbles:true})); document.dispatchEvent(new KeyboardEvent('keydown',{key:open?'Shift':'Escape'}))
        return bindings.map(b=>b.calls)
      }
    })
    const origin = 'http://127.0.0.1:31926'
    await p.route('**/*',r => {
      const u = r.request().url()
      if(u === origin+'/') return r.fulfill({contentType:'text/html',body:'<button id="outside">Outside</button><div id="app"></div><script src="/probe.js"></script>'})
      if(u === origin+'/probe.js') return r.fulfill({contentType:'application/javascript',body:code})
      unexpected.push(u);return r.abort()
    })
    await p.goto(origin); await p.waitForFunction(()=>!!window.fixture)
    const stats = () => p.evaluate(()=>window.stats()), count = n => p.evaluate(n=>window.fixture.resize(n),n)
    const menu = p.locator('body > .ui-popover-menu'), trigger = i => p.locator('#row'+i+' button.ui-pill--select')
    const all = n => [n,n,n,n], idle = await stats(), idleCalls = await p.evaluate(()=>window.probe())
    assert.deepEqual(idle,all(before?100:0)); assert.deepEqual(idleCalls,idle)
    await trigger(0).click(); assert.equal(await menu.count(),1)
    const open = await stats(); assert.deepEqual(open,all(before?100:1))
    const openCalls = await p.evaluate(()=>window.probe(true));assert.deepEqual(openCalls,open)
    const left = () => menu.evaluate(el=>parseFloat(el.style.left)), initial = await left()
    await p.evaluate(()=>{document.querySelector('#row0').style.marginLeft='32px';document.querySelector('#list').dispatchEvent(new Event('scroll'))})
    assert.equal(await left(),initial) // Deliberately preserve window-only, non-capture scroll.
    await p.evaluate(()=>window.dispatchEvent(new Event('scroll')));assert.equal(await left(),initial+32)
    await p.evaluate(()=>{document.querySelector('#row0').style.marginLeft='48px';window.dispatchEvent(new Event('resize'))})
    assert.equal(await left(),initial+48)
    await menu.getByText('One',{exact:true}).click(); await menu.getByText('Two',{exact:true}).click()
    assert.equal(await menu.locator('input:checked').count(),2)
    assert.equal(await menu.locator('input').last().isDisabled(),true)
    await menu.getByText('Off',{exact:true}).click({force:true})
    await p.locator('#row0 .ui-chip').first().click()
    assert.equal(await menu.count(),1); assert.deepEqual(await p.locator('#row0 .ui-chip').allTextContents().then(a=>a.map(x=>x.trim())),['Two'])
    await trigger(1).click(); assert.equal(await menu.count(),1); assert.equal(await menu.locator('input:checked').count(),0)
    assert.deepEqual(await stats(),open)
    await menu.getByText('One',{exact:true}).click()
    await p.keyboard.press('Escape'); assert.equal(await menu.count(),0); assert.deepEqual(await stats(),idle)
    await trigger(0).click(); await trigger(0).click(); assert.equal(await menu.count(),0)
    await trigger(0).click(); await p.locator('#outside').click(); assert.equal(await menu.count(),0)
    await p.locator('#row0').getByText('Clear',{exact:true}).click()
    const updates = await p.evaluate(()=>window.fixture.updates)
    assert.deepEqual(updates,[[0,[1]],[0,[1,'two']],[0,['two']],[1,[1]],[0,[]]])
    for (let i=0;i<3;i++) {
      await trigger(0).click(); await count(0); assert.equal(await menu.count(),0)
      assert.deepEqual(await stats(),all(0)); if(i<2) await count(100)
    }
    assert.deepEqual(await p.evaluate(()=>window.probe()),all(0))
    assert.deepEqual(errors,[]); assert.deepEqual(unexpected,[])
    console.log(JSON.stringify({mode,idle,idleCalls,open,openCalls,afterUnmount:await stats(),updates,backendRequests:0,pageErrors:0}))
  } finally { if(browser) await browser.close(); await fs.rm(dir,{recursive:true,force:true}) }
}
main().catch(e=>{console.error(e);process.exitCode=1})
