// Build the real component for mixed-mode controls; also exercise the exact release bundle on a teacher route.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {createRequire}=require('node:module'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [app,arg,override]=process.argv.slice(2),root=path.resolve(app),after=arg==='after',dist=path.resolve(override||path.join(root,'dist'))
assert(['before','after'].includes(arg))
async function run(){
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'glass-filter-')), from=createRequire(path.join(root,'package.json'))
 let browser
 try{
  await fs.writeFile(path.join(tmp,'entry.js'),`
import {createApp,h,ref,nextTick} from 'vue'
import Glass from '@/components/ui/LiquidGlass.vue'
const modes=ref(Array.from({length:10},(_,i)=>i<8?'occlusionBlur':'refract'))
const widths=ref(modes.value.map((_,i)=>60+i*5)); window.setWidth=async(i,w)=>{widths.value[i]=w;await nextTick()}
window.mode=async(i,m)=>{modes.value[i]=m;await nextTick()}
window.pop=async()=>{modes.value.pop();await nextTick()}
createApp({setup(){return ()=>modes.value.map((effect,i)=>h(Glass,{key:i,id:'pane'+i,effect,scale:-20-i,style:{width:widths.value[i]+'px',height:'35px'}},()=>h('button',{},'item '+i)))}}).mount('#app')`)
  const vite=from('vite'),vue=from('@vitejs/plugin-vue')
  const out=(await vite.build({root:tmp,configFile:false,logLevel:'error',plugins:[vue()],define:{'process.env.NODE_ENV':'"production"'},resolve:{alias:{'@':path.join(root,'src'),vue:from.resolve('vue/dist/vue.runtime.esm-bundler.js')}},build:{lib:{entry:path.join(tmp,'entry.js'),formats:['iife'],name:'GlassProbe'},write:false}}))[0].output
  const script=out.find(x=>x.type==='chunk').code, css=out.find(x=>x.fileName.endsWith('.css')).source
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
  const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  p.setDefaultTimeout(10000)
  const pages=[],writes=[],reads=[]
  p.on('pageerror',e=>pages.push(e.message))
  await p.routeWebSocket('**/*',w=>w.close())
  await p.addInitScript(()=>{
   const all=new Map()
   class Counted extends ResizeObserver {
    observe(el,opt){super.observe(el,opt);if(el.matches('.effect')){if(!all.has(this))all.set(this,new Set());all.get(this).add(el)}}
    unobserve(el){super.unobserve(el);all.get(this)?.delete(el)}
    disconnect(){super.disconnect();all.delete(this)}
   }
   window.ResizeObserver=Counted
   window.samples=()=>{
    const blur=[...document.querySelectorAll('.effect')].filter(e=>e.style.getPropertyValue('--liquid-backdrop-filter').includes('blur('))
    const observed=[...all.values()].flatMap(x=>[...x]);return {blur:blur.length,blurSvg:blur.filter(x=>x.querySelector(':scope > svg.filter')).length,blurObserved:observed.filter(x=>blur.includes(x)).length,observed:observed.length}
   }
   localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}
  })
  const origin='http://127.0.0.1:39157'
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url()),k=u.pathname
   if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
   if(u.origin!==origin)return r.abort()
   if(k==='/fixture')return r.fulfill({contentType:'text/html',body:'<link rel="stylesheet" href="/fixture.css"><div id="app"></div><script src="/fixture.js"></script>'})
   if(k==='/fixture.js')return r.fulfill({contentType:'application/javascript',body:script})
   if(k==='/fixture.css')return r.fulfill({contentType:'text/css',body:css})
   if(k.startsWith('/api/')){reads.push(k);return r.fulfill({json:{code:200,data:k==='/api/users/profile'?{id:71,username:'fixture-teacher',role:'TEACHER'}:k.includes('unread/count')?0:[]}})}
   const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
   return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
  })
  await p.goto(origin+'/fixture')
  const sample=()=>p.evaluate(()=>window.samples())
  const validate=(s,blur,refract)=>assert.deepEqual(s,{blur,blurSvg:after?0:blur,blurObserved:after?0:blur,observed:refract+(after?0:blur)})
  async function refract(n,width){
   const pane=p.locator('#pane'+n)
   await p.waitForFunction(([id,w])=>{
    const x=document.getElementById('pane'+id)?.querySelector('feImage')?.getAttribute('href')||''
    return decodeURIComponent(x).includes('viewBox="0 0 '+w+' 35"')
   },[n,width])
   const data=await pane.evaluate(el=>{
    const style=getComputedStyle(el).backdropFilter,id=el.querySelector('filter').id,resolved=document.getElementById(id)
    return {local:el.contains(resolved),scale:resolved.querySelector('feDisplacementMap').getAttribute('scale'),style,id}
   })
   assert(data.style.includes('#'+data.id),data.style);assert.equal(data.local,after)
   if(after)assert.equal(data.scale,String(-20-n))
   return data
  }
  const initial=await sample();validate(initial,8,2)
  const last=await refract(9,105);const other=await refract(8,100)
  assert.equal(last.id!==other.id,after)
  const blurStyle=await p.locator('#pane1').evaluate(e=>{
   const css=getComputedStyle(e),slot=e.firstElementChild.getBoundingClientRect(),root=e.getBoundingClientRect()
   return {backdrop:css.backdropFilter,radius:css.borderRadius,slotSize:[slot.width,slot.height],rootSize:[root.width,root.height],text:e.firstElementChild.innerText}
  })
  assert.deepEqual(blurStyle,{backdrop:'blur(18px) saturate(1.8) contrast(1.12)',radius:'16px',slotSize:[65,35],rootSize:[65,35],text:'item 1'})
  await p.evaluate(()=>window.setWidth(9,130));await refract(9,130)
  await p.evaluate(()=>window.mode(7,'refract'));await refract(7,95);validate(await sample(),7,3)
  await p.evaluate(()=>window.mode(9,'occlusionBlur'));validate(await sample(),8,2)
  await p.evaluate(()=>window.mode(9,'refract'));await refract(9,130);validate(await sample(),7,3)
  assert.equal(await p.getByRole('button',{name:/^item /}).count(),10)
  await p.evaluate(()=>window.pop());validate(await sample(),7,2)
  await p.goto(origin+'/teacher/profile/basic')
  await p.getByRole('heading',{name:'Profile Info',exact:true}).waitFor()
  await p.waitForFunction(()=>window.samples().blur>5)
  const teacher=await sample()
  assert.equal(teacher.blurSvg,after?0:teacher.blur);assert.equal(teacher.blurObserved,after?0:teacher.blur)
  const lang=p.getByRole('button',{name:'EN',exact:true});await lang.click();await p.getByRole('button',{name:/^English/}).waitFor();await p.keyboard.press('Escape');await p.getByRole('button',{name:/^English/}).waitFor({state:'hidden'})
  assert.deepEqual(writes,[]);assert.deepEqual(pages,[]);assert.deepEqual([...reads].sort(),['/api/users/profile','/api/users/profile','/api/chat/conversations/my','/api/notifications/my','/api/notifications/unread/count','/api/teachers/contacts','/api/teachers/my-courses'].sort())
  console.log('PASS glass-mode-work',arg,JSON.stringify({initial,teacher,blurStyle,pane9ResolvesOwnFilter:last.local,mixedToggleResizeUnmount:true,teacherLangEscape:true,reads,writes,pages}))
 }finally{if(browser)await browser.close();await fs.rm(tmp,{recursive:true,force:true})}
}
run().catch(e=>{console.error(e);process.exitCode=1})
