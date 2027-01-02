// Real compiled single-select component, local synthetic DOM; never calls a backend.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{createRequire}=require('node:module'),assert=require('node:assert/strict')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const root=path.resolve(process.argv[2]),mode=process.argv[3],before=mode==='before'
assert(['before','after'].includes(mode))
async function main(){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'select-listeners-'));let browser
 try{
 const from=createRequire(path.join(root,'package.json')),vite=from('vite'),vue=from('@vitejs/plugin-vue'),entry=path.join(dir,'entry.js')
 await fs.writeFile(entry,`
import {createApp,h,ref,nextTick} from 'vue'
import Select from '@/components/ui/filters/GlassPopoverSelect.vue'
const n=ref(12),tele=ref(true),value=ref(1),events=[]
window.fx={async count(x){n.value=x;await nextTick()},async teleport(x){tele.value=x;await nextTick()},events,reset(){events.length=0}}
createApp({setup(){return ()=>h('div',{id:'scroller',style:{overflow:'auto',height:'300px',width:'420px'}},Array.from({length:n.value},(_,i)=>h('div',{key:i,id:'row'+i},[h(Select,{modelValue:value.value,options:[{label:'One',value:1},{label:'Two',value:2},{label:'Disabled',value:3,disabled:true}],teleport:tele.value,disabled:i===11,onOpen:()=>events.push('open:'+i),onClose:()=>events.push('close:'+i),'onUpdate:modelValue':v=>{value.value=v;events.push('update:'+v)},onChange:v=>events.push('change:'+v)})])))}}).mount('#app')
`)
 const bundle=await vite.build({configFile:false,root:dir,logLevel:'error',define:{'process.env.NODE_ENV':'"production"'},plugins:[vue()],resolve:{alias:{'@':path.join(root,'src'),vue:from.resolve('vue/dist/vue.runtime.esm-bundler.js')}},build:{lib:{entry,name:'SingleSelectProbe',formats:['iife']},write:false,minify:false}})
 const code=bundle[0].output.find(x=>x.type==='chunk').code
 const bin=process.env.CHROMIUM_PATH?null:(await import(require.resolve('@sparticuz/chromium'))).default
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||await bin.executablePath(),args:bin?.args||['--no-sandbox'],headless:true})
 const p=await browser.newPage({serviceWorkers:'block',viewport:{width:900,height:700}}),errors=[],unexpected=[]
 p.setDefaultTimeout(6000);p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{
  // Record registrations on the exact targets the component subscribes to.
  const sets=[],add=EventTarget.prototype.addEventListener,remove=EventTarget.prototype.removeEventListener
  for(const [target,type] of [[window,'resize'],[window,'scroll'],[document,'click'],[document,'keydown']])sets.push({target,type,handlers:new Set()})
  EventTarget.prototype.addEventListener=function(t,fn,...rest){sets.find(s=>s.target===this&&s.type===t)?.handlers.add(fn);return add.call(this,t,fn,...rest)}
  EventTarget.prototype.removeEventListener=function(t,fn,...rest){sets.find(s=>s.target===this&&s.type===t)?.handlers.delete(fn);return remove.call(this,t,fn,...rest)}
  window.totals=()=>sets.map(s=>s.handlers.size)
 })
 await p.route('**/*',r=>{const u=r.request().url();if(u==='http://127.0.0.1:31914/')return r.fulfill({contentType:'text/html',body:'<button id="outside">Outside</button><div id="app"></div><script src="/probe.js"></script>'});if(u==='http://127.0.0.1:31914/probe.js')return r.fulfill({contentType:'application/javascript',body:code});unexpected.push(u);return r.abort()})
 await p.goto('http://127.0.0.1:31914/');await p.waitForFunction(()=>!!window.fx)
 const totals=()=>p.evaluate(()=>window.totals()), events=()=>p.evaluate(()=>window.fx.events),reset=()=>p.evaluate(()=>window.fx.reset()),count=n=>p.evaluate(n=>window.fx.count(n),n)
 const escape=()=>p.locator('#outside').dispatchEvent('keydown',{key:'Escape',bubbles:true})
 const menu=p.locator('.ui-popover-menu'),open=i=>p.locator('#row'+i+' button').first().click()
 const idle=await totals();assert.deepEqual(idle,before?[12,12,12,12]:[0,0,0,0])
 await escape();const idleCloses=(await events()).length;assert.equal(idleCloses,before?12:0);await reset()
 assert(await p.locator('#row11 button').isDisabled())
 await open(1);assert.equal(await menu.count(),1);assert.equal(await menu.locator('button').last().isDisabled(),true)
 const live=await totals();assert.deepEqual(live,before?[12,12,12,12]:[1,1,1,1])
 const left=()=>menu.evaluate(x=>parseFloat(x.style.left)),original=await left()
 await p.evaluate(()=>{document.querySelector('#row1').style.marginLeft='48px';document.querySelector('#scroller').dispatchEvent(new Event('scroll'))})
 assert.equal(await left(),original+48)
 await p.evaluate(()=>{document.querySelector('#row1').style.marginLeft='20px';window.dispatchEvent(new Event('resize'))})
 assert.equal(await left(),original+20)
 await menu.dispatchEvent('keydown',{key:'ArrowDown'});await menu.dispatchEvent('keydown',{key:'Enter'})
 assert.deepEqual(await events(),['open:1','update:2','change:2','close:1']);assert.equal(await menu.count(),0)
 await reset();await open(0);await escape();assert.equal(await menu.count(),0)
 const escapeCloses=(await events()).filter(x=>x.startsWith('close:')).length;assert.equal(escapeCloses,before?12:1)
 await reset();await open(0);await p.locator('#outside').click();assert.deepEqual(await events(),['open:0','close:0'])
 await reset();await open(0);await open(0);assert.deepEqual(await events(),['open:0','close:0'])
 await p.evaluate(()=>window.fx.teleport(false));await reset();await open(0)
 assert.equal(await p.locator('#row0 .ui-popover-menu').count(),1);await menu.getByRole('button',{name:'One',exact:true}).click()
 assert.deepEqual(await events(),['open:0','update:1','change:1','close:0'])
 await open(1);await count(0);assert.deepEqual(await totals(),before?[0,0,0,12]:[0,0,0,0])
 for(let i=0;i<3;i++){await count(12);await open(0);await count(0)}
 const afterUnmount=await totals();assert.deepEqual(afterUnmount,before?[0,0,0,48]:[0,0,0,0])
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
 console.log(JSON.stringify({mode,idle,open:live,idleEscapeCloses:idleCloses,openEscapeCloses:escapeCloses,afterUnmount,backendRequests:0,pageErrors:0}))
 }finally{if(browser)await browser.close();await fs.rm(dir,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1})
