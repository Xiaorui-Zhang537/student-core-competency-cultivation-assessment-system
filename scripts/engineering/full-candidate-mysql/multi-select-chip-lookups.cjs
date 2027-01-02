// node multi-select-chip-lookups.cjs FRONTEND_ROOT before|after
// FRONTEND_ROOT must contain the checked-out component and its locked node_modules.
// PLAYWRIGHT_MODULE/CHROMIUM_PATH are optional local installations.
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const {createRequire} = require('node:module')
const assert = require('node:assert/strict')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const root = path.resolve(process.argv[2])
const mode = process.argv[3]
assert.ok(['before','after'].includes(mode))

async function main(){
 const dir = await fs.mkdtemp(path.join(os.tmpdir(),'chip-lookups-'))
 let browser
 try {
 const from = createRequire(path.join(root,'package.json'))
 const vite = from('vite'), vue = from('@vitejs/plugin-vue')
 await fs.writeFile(path.join(dir,'entry.js'), `
import {createApp,h,ref,nextTick} from 'vue'
import Multi from '@/components/ui/filters/GlassMultiSelect.vue'
let reads=0
const items=ref([]), selected=ref([]), emissions=[]
function make(k,label,disabled=false){return { k,label,disabled,get value(){reads++;return this.k} }}
window.fx = {
 reset(){reads=0},reads(){return reads}, model(){return selected.value},emissions(){return emissions},
 async change(v){selected.value=v;await nextTick()},
 async data(rows){items.value=rows.map(r=>make(...r));await nextTick()},
 async rename(i,l){items.value[i].label=l;await nextTick()},
 async rekey(i,k){items.value[i].k=k;await nextTick()},
 async reverse(){items.value.reverse();await nextTick()}
}
createApp({setup(){return ()=>h(Multi,{options:items.value,modelValue:selected.value,label:'Select items',placeholder:'Pick items',clearText:'Clear','onUpdate:modelValue':v=>{emissions.push(v);selected.value=v}})}}).mount('#app')
`)
 const file = await vite.build({configFile:false,root:dir,logLevel:'error',define:{'process.env.NODE_ENV':'"production"'},plugins:[vue()],resolve:{alias:{
  '@':path.join(root,'src'),vue:from.resolve('vue/dist/vue.runtime.esm-bundler.js')
 }},build:{lib:{entry:path.join(dir,'entry.js'),name:'ChipProbe',formats:['iife']},write:false,minify:false}})
 const code=file[0].output.find(x=>x.type==='chunk').code
 const bin = process.env.CHROMIUM_PATH ? null : (await import(require.resolve('@sparticuz/chromium'))).default
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || await bin.executablePath(),args:bin?.args || ['--no-sandbox','--disable-setuid-sandbox'],headless:true})
 const page=await browser.newPage({serviceWorkers:'block'})
 const errors=[], requests=[], unexpected=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.route('**/*',async r=>{
  const u=r.request().url(); requests.push(u)
  if(u==='https://chips.test/')return r.fulfill({contentType:'text/html',body:'<div id="app"></div><script src="/probe.js"></script>'})
  if(u==='https://chips.test/probe.js')return r.fulfill({contentType:'application/javascript',body:code})
  unexpected.push(u);return r.abort()
 })
 await page.goto('https://chips.test/')
 if(errors.length)throw new Error(errors.join('; ')); const call=(fn,...args)=>page.evaluate(([f,a])=>window.fx[f](...a),[fn,args])
 const chips=()=>page.locator('.ui-chip').allTextContents()
 const labels=async a=>assert.deepEqual((await chips()).map(s=>s.trim()),a)
 const rows=Array.from({length:200},(_,i)=>[i+1,'File '+(i+1)])
 const keys=Array.from({length:40},(_,i)=>200-i)
 await call('data',rows); assert.equal(await call('reads'),0); await labels([])
 await call('change',[1]); assert.equal(await call('reads'),1); await labels(['File 1'])
 await call('reset');await call('change',keys)
 const first=await call('reads');assert.equal(first,mode==='before'?7220:200)
 await labels(keys.map(k=>'File '+k))
 await call('reset');await page.locator('.ui-chip').nth(7).click()
 const keep=keys.filter(k=>k!==193), removed=await call('reads')
 assert.equal(removed,mode==='before'?7027:0)
 assert.deepEqual(await call('model'),keep);await labels(keep.map(k=>'File '+k))
 await call('reset');await call('rename',199,'Changed');await labels(keep.map(k=>k===200?'Changed':'File '+k))
 const rename=await call('reads');assert.equal(rename,mode==='before'?7027:0)
 await page.getByRole('button',{name:'Clear',exact:true}).click()
 await labels([]);assert.deepEqual(await call('model'),[])
 assert.ok(await page.getByText('Pick items',{exact:true}).isVisible())
 await call('data',[[2,'First'],['2','Second'],[0,''],['x','Letter']]);await call('change',['2',0,'missing','x'])
 await labels(['First','0','missing','Letter']);await call('rename',0,'First changed')
 await labels(['First changed','0','missing','Letter'])
 await call('reverse');await labels(['Second','0','missing','Letter'])
 await call('rekey',2,3);await labels(['First changed','0','missing','Letter'])
 await call('data',[[3,'Third'],[9,'Cannot choose',true],[4,'Fourth']])
 await call('change',['4','free']);await labels(['Fourth','free'])
 await page.locator('#app button').last().click()
 const checks=page.locator('label input[type="checkbox"]')
 assert.equal(await checks.count(),3);assert.equal(await checks.nth(0).isChecked(),false)
 assert.equal(await checks.nth(1).isDisabled(),true);assert.equal(await checks.nth(2).isChecked(),true)
 await checks.nth(0).check({force:true});await labels(['Fourth','free','Third'])
 assert.deepEqual(await call('model'),[4,'free',3]);assert.equal(await checks.nth(0).isChecked(),true)
 await page.keyboard.press('Escape');assert.equal(await checks.count(),0)
 assert.deepEqual(await call('emissions'),[keep,[],[4,'free',3]])
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);assert.equal(requests.length,2)
 console.log(JSON.stringify({mode,options:200,selected:40,firstReads:first,afterChipRemoval:removed,afterLabelEdit:rename,emptyReads:0,singleEarlyHitReads:1,appErrors:errors.length,backendRequests:0}))
 } finally {if(browser)await browser.close();await fs.rm(dir,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1})
