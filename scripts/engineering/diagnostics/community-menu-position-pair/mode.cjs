// Supplemental mounted-component fixture: changing teleport while open must rebind observers.
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),assert=require('node:assert/strict')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const front=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after';assert(['before','after'].includes(mode))
const req=createRequire(path.join(front,'package.json'))
;(async()=>{
 const {build}=req('vite'),vue=req('@vitejs/plugin-vue')
 const dir=fs.mkdtempSync(path.join(front,'.scoped-select-test-')),out=path.join(dir,'dist')
 let browser
 try{
  fs.writeFileSync(path.join(dir,'index.html'),'<div id="app"></div><script type=module src="./entry.js"></script>')
  fs.writeFileSync(path.join(dir,'entry.js'),`import {createApp,h,ref,nextTick} from 'vue';import Select from '@/components/ui/filters/GlassPopoverSelect.vue';
   const tele=ref(false),value=ref('a'),shown=ref(true),notes=[];
   createApp({setup:()=>()=>shown.value?h(Select,{teleport:tele.value,options:[{value:'a',label:'First'},{value:'b',label:'Next'}],modelValue:value.value,onOpen:()=>notes.push('open'),onClose:()=>notes.push('close'),'onUpdate:modelValue':v=>{value.value=v;notes.push(v)}}):null}).mount('#app');
   window.fixture={set:v=>{tele.value=v},off:()=>{shown.value=false},flush:async()=>{await nextTick();await nextTick()},notes}`)
  await build({configFile:false,root:dir,resolve:{alias:{'@':path.join(front,'src')}},plugins:[vue()],build:{outDir:out},logLevel:'warn'})
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE})
  const p=await browser.newPage({serviceWorkers:'block'}),origin='http://127.0.0.1:39638';let errors=[];p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',r=>{const u=new URL(r.request().url());assert.equal(u.origin,origin);const f=path.resolve(out,'.'+(u.pathname==='/'?'/index.html':u.pathname));assert(f.startsWith(out+path.sep));return r.fulfill({path:f})})
  await p.goto(origin);await p.locator('#app button').first().waitFor()
  const obs=await p.evaluate(async()=>{
   const {set,flush,off,notes}=window.fixture,btn=document.querySelector('#app button'),anchor=btn.parentElement
   const rect=anchor.getBoundingClientRect.bind(anchor);let n=0
   anchor.getBoundingClientRect=()=>{n++;return rect()}
   const burst=()=>{const start=n;for(let i=0;i<5;i++)window.dispatchEvent(new Event('resize'));return n-start}
   const where=()=>{const el=document.querySelector('.ui-popover-menu');return el?(anchor.contains(el)?'local':'portal'):'closed'}
   const values=[]
   btn.click();await flush();values.push([where(),burst()])
   set(true);await flush();values.push([where(),burst()])
   const menu=document.querySelector('.ui-popover-menu');const pos={width:parseFloat(menu.style.width),anchorWidth:rect().width}
   set(false);await flush();values.push([where(),burst()])
   document.querySelector('.ui-popover-menu button:nth-child(2)').click();await flush();values.push([where(),burst()])
   btn.click();await flush();set(true);await flush();off();await flush();values.push([where(),burst()])
   return {values,pos,notes}
  })
  assert.deepEqual(obs.values,[['local',after?0:5],['portal',5],['local',after?0:5],['closed',0],['closed',0]])
  assert.equal(obs.pos.width,obs.pos.anchorWidth);assert.deepEqual(obs.notes,['open','b','close','open']);assert.deepEqual(errors,[])
  console.log('PASS',mode,'live mode local/portal/local, selection, open portal unmount',JSON.stringify(obs))
 }finally{if(browser)await browser.close();fs.rmSync(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1})
