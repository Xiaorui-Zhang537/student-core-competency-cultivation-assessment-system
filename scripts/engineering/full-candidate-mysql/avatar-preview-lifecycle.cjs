// Compile the checked-out avatar component with its real file/HTTP clients; serve only synthetic GETs.
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os')
const {createRequire} = require('node:module'), assert = require('node:assert/strict')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const root = path.resolve(process.argv[2]), mode = process.argv[3], before = mode === 'before'
assert.ok(['before','after'].includes(mode))
const origin='http://127.0.0.1:31237'
async function run(){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'avatar-preview-'));let browser
 try {
 const from=createRequire(path.join(root,'package.json')), vite=from('vite'), vue=from('@vitejs/plugin-vue')
 const entry=path.join(dir,'entry.js'), locale=path.join(dir,'locale.js')
 await fs.writeFile(locale,"export const i18n={global:{locale:{value:'en-US'}}}")
 await fs.writeFile(entry,`
import {createApp,h,ref,nextTick} from 'vue'
import Avatar from '@/components/ui/UserAvatar.vue'
import {fileApi} from '@/api/file.api'
import {api} from '@/api/config'
const source=ref(null), shown=ref(true), fallback=ref(null), mode=ref('auto')
const opened=[],closed=[],settled=[]
const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL)
URL.createObjectURL=blob=>{const url=create(blob);opened.push(url);return url}
URL.revokeObjectURL=url=>{closed.push(url);return revoke(url)}
for(const [obj,key] of [[fileApi,'getPreview'],[api,'get']]){
 const impl=obj[key];obj[key]=async function(...args){try{return await impl.apply(this,args)}finally{setTimeout(()=>settled.push(String(args[0])),0)}}
}
localStorage.setItem('token','fixture')
window.fx={opened,closed,settled,async select(v){source.value=v;await nextTick()},async show(v){shown.value=v;await nextTick()},async fallback(v){fallback.value=v;await nextTick()},async mode(v){mode.value=v;await nextTick()}}
createApp({setup(){return ()=>shown.value?h(Avatar,{avatar:source.value,fallbackSrc:fallback.value,mode:mode.value},{default:()=>h('span',{id:'placeholder'},'Initials')}):null}}).mount('#app')
`)
 const result=await vite.build({configFile:false,root:dir,logLevel:'error',define:{'process.env.NODE_ENV':'"production"'},plugins:[vue()],resolve:{alias:[{find:'@/i18n',replacement:locale},{find:'@',replacement:path.join(root,'src')},{find:'vue',replacement:from.resolve('vue/dist/vue.runtime.esm-bundler.js')}]},build:{lib:{entry,name:'AvatarFixture',formats:['iife']},write:false,minify:false}})
 const js=result[0].output.find(o=>o.type==='chunk').code
 const bin=process.env.CHROMIUM_PATH?null:(await import(require.resolve('@sparticuz/chromium'))).default
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||await bin.executablePath(),args:bin?.args||['--no-sandbox'],headless:true})
 const page=await browser.newPage({serviceWorkers:'block'});page.setDefaultTimeout(6000)
 const errors=[],unexpected=[],reads=[],pending=new Map()
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2"/></svg>'
 page.on('pageerror',e=>errors.push(e.message))
 await page.route('**/*',async r=>{
   const u=new URL(r.request().url())
   if(u.origin===origin && r.request().method()==='GET'){
     if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:'<div id="app"></div><script src="/probe.js"></script>'})
     if(u.pathname==='/probe.js')return r.fulfill({contentType:'application/javascript',body:js})
     const m=u.pathname.match(/^\/api\/files\/(\d+)\/preview$/),other=u.pathname==='/api/custom/avatar'
     if(m||other){const id=m?m[1]:'/custom/avatar';reads.push(id);const key=id+'#'+reads.filter(i=>i===id).length;pending.set(key,r);return}
     if(u.pathname==='/direct.svg')return r.fulfill({contentType:'image/svg+xml',body:svg})
   }
   unexpected.push(r.request().method()+' '+u.pathname);return r.abort()
 })
 await page.goto(origin);await page.waitForFunction(()=>!!window.fx)
 const call=(name,arg)=>page.evaluate(([n,a])=>window.fx[n](a),[name,arg])
 const img=()=>page.locator('#app img').getAttribute('src',{timeout:1500})
 const src=()=>page.evaluate(()=>document.querySelector('#app img')?.getAttribute('src')||null)
 const state=()=>page.evaluate(()=>({opened:window.fx.opened,closed:window.fx.closed}))
 const select=v=>call('select',v)
 async function seen(id,n=1){const k=id+'#'+n,end=Date.now()+6000;while(!pending.has(k)){assert(Date.now()<end,'no read '+k);await new Promise(r=>setTimeout(r,10))}return k}
 async function settle(id,ok=true,n=1){const k=await seen(id,n), prev=await page.evaluate(id=>window.fx.settled.filter(x=>x===id).length,id);const r=pending.get(k);pending.delete(k);await r.fulfill(ok?{contentType:'image/svg+xml',body:svg}:{status:503,json:{message:'fixture'}})
   await page.waitForFunction(([id,prev])=>window.fx.settled.filter(x=>x===id).length>prev,[id,prev])
 }
 const slot=()=>page.locator('#placeholder').isVisible()
 // Previous success and failure cannot replace/clear the latest preview.
 assert(await slot());await select('1');await select('/files/2/preview');await settle('2');const latest=await img()
 await settle('1');const staleOverwrite=(await img())!==latest;assert.equal(staleOverwrite,before)
 await select('3');const awaitingPrevious=!!(await src());assert.equal(awaitingPrevious,before)
 await select('4');await settle('4');const fourth=await img()
 await settle('3',false);const staleFailure=(await src())!==fourth;assert.equal(staleFailure,before)
 // Clearing a loaded file releases the URL and shows supplied fallback/slot; no extra read.
 await select('5');await settle('5');const fifth=await img();await select(null)
 assert.equal((await src())===fifth,before)
 const fallback='data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
 await call('fallback',fallback);if(!before)assert.equal(await img(),fallback)
 // Relative non-ID route, direct background, direct image, current read failure and no-token case.
 await select('/custom/avatar');await settle('/custom/avatar');assert.match(await img(),/^blob:/)
 const relative=await img();await select(origin+'/direct.svg');assert.equal(await src(),null);assert.equal((await state()).closed.includes(relative),!before)
 assert((await page.locator('#app > div').getAttribute('style')).includes('/direct.svg'))
 await call('mode','img');assert.equal(await img(),origin+'/direct.svg')
 await select('6');await settle('6',false);assert.equal(await img(),fallback)
 await page.evaluate(()=>localStorage.removeItem('token'));await select('7');assert.equal(await img(),fallback)
 await page.evaluate(()=>localStorage.setItem('token','fixture'))
 // Same ID in two visits: comparing only the file ID cannot reject the first visit.
 await select('9');await seen('9');await select('10');await seen('10');await select('9')
 await settle('9',true,2);const currentNine=await img();await settle('10',false);await settle('9')
 const staleRevisit=await img()!==currentNine;assert.equal(staleRevisit,before)
 await select('8');await call('show',false);const count=(await state()).opened.length;await settle('8')
 const end=await state(),postUnmount=end.opened.length-count,live=end.opened.filter(u=>!end.closed.includes(u)).length
 assert.equal(postUnmount,before?1:0);if(!before){assert.equal(live,0);assert.equal(new Set(end.closed).size,end.closed.length)}
 assert.deepEqual(reads,['1','2','3','4','5','/custom/avatar','6','9','10','9','8']);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
 console.log(JSON.stringify({mode,staleOverwrite,awaitingPrevious,staleFailure,staleRevisit,postUnmountAllocations:postUnmount,unreleased:live,reads:reads.length,pageErrors:errors.length}))
 }finally{if(browser)await browser.close();await fs.rm(dir,{recursive:true,force:true})}
}
run().catch(e=>{console.error(e);process.exitCode=1})
