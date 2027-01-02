// Synthetic document with two independently scrollable ancestors of the exact compiled EmojiPicker.
// Native element scroll, real Chromium layout; skin is minimal to expose geometry without app backgrounds.
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),assert=require('node:assert/strict')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const front=path.resolve(process.argv[2]),mode=process.argv[3],after=mode==='after';assert(['before','after'].includes(mode))
const req=createRequire(path.join(front,'package.json'))
;(async()=>{
 const {build}=req('vite'),vue=req('@vitejs/plugin-vue')
 const dir=fs.mkdtempSync(path.join(front,'.emoji-scroll-test-')),out=path.join(dir,'dist')
 let browser
 try{
  fs.writeFileSync(path.join(dir,'index.html'),`<!doctype html><meta charset=utf-8><style>
   body {margin:0;min-height:1800px}
   #outer {height:320px;width:550px;overflow:auto;margin:100px}
   #inner {height:230px;width:450px;overflow:auto;margin:80px}
   .inner-content {height:600px;padding-top:85px}
   .outer-content {height:800px}
   .inline-block {display:inline-block}
   .grid-cols-8 {display:grid;grid-template-columns:repeat(8,1fr);position:fixed;z-index:10000;width:240px;max-height:224px;overflow:auto;box-sizing:border-box}
   </style><div id="app"></div><button id="outside">Outside</button><script type=module src="./entry.js"></script>`)
  fs.writeFileSync(path.join(dir,'entry.js'),`import {createApp,h,ref,nextTick} from 'vue';import {createI18n} from 'vue-i18n';import Emoji from '@/components/ui/EmojiPicker.vue';
   const shown=ref(true),notes=[];
   const app=createApp({setup:()=>()=>h('div',{id:'outer'},[h('div',{class:'outer-content'},[h('div',{id:'inner'},[h('div',{class:'inner-content'},[shown.value?h(Emoji,{onEmoji:v=>notes.push(['emoji',v]),onSelect:v=>notes.push(['select',v])}):null])])])])});
   app.use(createI18n({legacy:false,locale:'en',messages:{en:{shared:{emojiPicker:{button:'Emoji'}}}}}));app.directive('glass',{});app.mount('#app');
   window.fixture={off:()=>{shown.value=false},flush:async()=>{await nextTick();await nextTick()},notes}`)
  await build({configFile:false,root:dir,resolve:{alias:{'@':path.join(front,'src')}},plugins:[vue()],build:{outDir:out},logLevel:'warn'})
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE})
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1024,height:900}}),origin='http://127.0.0.1:39644';let errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',r=>{const u=new URL(r.request().url());assert.equal(u.origin,origin);const f=path.resolve(out,'.'+(u.pathname==='/'?'/index.html':u.pathname));assert(f.startsWith(out+path.sep));return r.fulfill({path:f})})
  await p.goto(origin);await p.locator('#app button').first().waitFor()
  const obs=await p.evaluate(async()=>{
   const {flush,off,notes}=window.fixture,btn=document.querySelector('#app button'),anchor=btn.parentElement,outer=document.querySelector('#outer'),inner=document.querySelector('#inner')
   const nativeRect=Element.prototype.getBoundingClientRect,rect=()=>nativeRect.call(anchor);let reads=0,cap=0
   anchor.getBoundingClientRect=()=>{reads++;return rect()}
   const raf=()=>new Promise(r=>requestAnimationFrame(r)),settle=async()=>{await flush();await raf();await raf()}
   window.addEventListener('scroll',()=>cap++,true)
   const where=()=>{const p=document.querySelector('.grid-cols-8');const a=rect();const wanted=a.bottom+6+224<=window.innerHeight-8?a.bottom+6:Math.max(8,a.top-224-6);return p?{left:parseFloat(p.style.left),top:parseFloat(p.style.top),expectedTop:wanted,expectedLeft:Math.max(8,Math.min(a.left,window.innerWidth-240-8)),anchorTop:a.top}:null}
   const doScroll=async(el,n)=>{
    const old=where(),initial=reads,events=cap; const start=el===window?window.scrollY:el.scrollTop
    const got=new Promise(resolve=>(el===window?document:el).addEventListener('scroll',resolve,{once:true}))
    if(el===window)window.scrollTo(0,start+n);else el.scrollTop=start+n
    await got;await settle()
    return {reads:reads-initial,events:cap-events,old,new:where()}
   }
   btn.click();await settle();const onOpen=reads
   const inner1=await doScroll(inner,32),outer1=await doScroll(outer,28),window1=await doScroll(window,50)
   const beforeResize=reads;window.dispatchEvent(new Event('resize'));await settle();const resize=reads-beforeResize
   const selected=document.querySelector('.grid-cols-8 button');selected.click();await settle();const closed=await doScroll(inner,12)
   btn.click();await settle();document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await settle();const escape=await doScroll(outer,10)
   btn.click();await settle();document.querySelector('#outside').click();await settle();const outside=await doScroll(window,20)
   btn.click();await settle();off();await settle();const unmount=await doScroll(inner,11)
   return {onOpen,scroll:[inner1,outer1,window1],resize,notes,closed:[closed,escape,outside,unmount]}
  })
  assert.equal(obs.onOpen,2)
  for(let i=0;i<obs.scroll.length;i++){
   const x=obs.scroll[i];assert.equal(x.events,1)
   assert.equal(x.reads,after||i===2?1:2)
   assert(Math.abs(x.old.anchorTop-x.new.anchorTop)>=20)
   for(const where of [x.old,x.new]){assert(Math.abs(where.top-where.expectedTop)<0.1);assert(Math.abs(where.left-where.expectedLeft)<0.1)}
  }
  assert.equal(obs.resize,1)
  assert.deepEqual(obs.notes,[['emoji','😀'],['select','😀']])
  for(const closed of obs.closed){assert.equal(closed.reads,0);assert.equal(closed.events,1);assert.equal(closed.old,null);assert.equal(closed.new,null)}
  assert.deepEqual(errors,[])
  console.log('PASS',mode,'native nested-element scroll, document scroll, resize, pick/escape/outside/unmount',JSON.stringify(obs))
 }finally{if(browser)await browser.close();fs.rmSync(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1})
