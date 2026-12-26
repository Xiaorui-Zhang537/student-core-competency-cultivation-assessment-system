// node comment-menu-listeners.cjs FRONTEND_ROOT before|after
// Compile the real recursive comment and its Button. Store, network, router and
// decorative components are boundaries; all comments and reply reads are synthetic.
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const {createRequire} = require('node:module')
const assert = require('node:assert/strict')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const root = path.resolve(process.argv[2]), mode = process.argv[3]
assert.ok(['before','after'].includes(mode))
const before = mode === 'before'
const pagination = process.argv[4] === 'pagination'

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'comment-menus-'))
  let browser
  try {
    const from = createRequire(path.join(root,'package.json'))
    const vite = from('vite'), vue = from('@vitejs/plugin-vue')
    const stubs = {
      'vue-router': 'export const useRouter=()=>({push:x=>window.fx.routes.push(x)})',
      'vue-i18n': 'export const useI18n=()=>({t:x=>x})',
      '@/stores/auth': "export const useAuthStore=()=>({user:{id:9},userRole:'STUDENT'})",
      '@/stores/community': 'export const useCommunityStore=()=>({})',
      '@/api/community.api': 'export const communityApi={getCommentsByPostId:(p,q)=>window.fx.read(p,q)}',
      '@/api/admin.api': 'export const adminApi={}',
      '@/api/notification.api': 'export const notificationAPI={}',
      '@/stores/ui': 'export const useUIStore=()=>({})',
    }
    for(const name of ['GlassModal','EmojiPicker','UserAvatar','LiquidGlass','inputs/GlassTextarea'])
      stubs['@/components/ui/'+name+'.vue']='export default {render(){return null}}'
    if (pagination) Object.assign(stubs, require('./comment-reply-pagination.cjs').stubs)
    let idx=0
    const aliases=[]
    for(const [key,code] of Object.entries(stubs)){
      const dest=path.join(dir,'stub'+(++idx)+'.js')
      await fs.writeFile(dest,code)
      aliases.push({find:key,replacement:dest})
    }
    await fs.writeFile(path.join(dir,'entry.js'),`
import {createApp,ref,h,nextTick} from 'vue'
import Thread from '@/components/comments/CommentThread.vue'
const ids=ref([]), admin=ref(false), calls=[], routes=[], errors=[]
const comment=id=>({id,content:'Comment '+id,author:{id:9,username:'User '+id},likeCount:3})
let settle
window.fx={
  calls,routes,errors,
  async show(list,isAdmin=false){admin.value=isAdmin;ids.value=list;await nextTick()},
  resolve(){settle({items:[],total:0})},
  read(post,q){
    calls.push([post,q.parentId,q.page,q.size])
    if(q.parentId===500)return new Promise(resolve=>{settle=resolve})
    if(q.parentId===501)throw Error('expected synthetic reply read error')
    if(q.parentId===1) return {items:(q.page===1?Array.from({length:10},(_,i)=>101+i):[111]).map(comment),total:11}
    return {items:[],total:0}
  }
}
${pagination ? require('./comment-reply-pagination.cjs').readBoundary : ''}
const app=createApp({setup(){return ()=>h('main',ids.value.map(id=>h('section',{key:id,'data-id':id},[
  h(Thread,{comment:comment(id),postId:42,adminModeration:admin.value})
])))}})
app.config.errorHandler=(e)=>errors.push(e.message)
app.directive('glass',{})
app.mount('#app')
`)
    const built=await vite.build({configFile:false,root:dir,logLevel:'error',define:{'process.env.NODE_ENV':'"production"'},
      plugins:[vue()],resolve:{alias:[...aliases,{find:'@',replacement:path.join(root,'src')},
      {find:'vue',replacement:from.resolve('vue/dist/vue.runtime.esm-bundler.js')}]},
      build:{lib:{entry:path.join(dir,'entry.js'),name:'CommentProbe',formats:['iife']},write:false,minify:false}})
    const code=built[0].output.find(x=>x.type==='chunk').code
    const bin=process.env.CHROMIUM_PATH?null:(await import(require.resolve('@sparticuz/chromium'))).default
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||await bin.executablePath(),args:bin?.args||['--no-sandbox','--disable-setuid-sandbox'],headless:true})
    const unexpected=[],pageErrors=[]
    async function setup(){
      const page=await browser.newPage({serviceWorkers:'block'})
      page.on('pageerror',e=>pageErrors.push(e.message))
      await page.addInitScript(()=>{
        let fired=0;const wrappers=new Map()
        const add=document.addEventListener.bind(document),remove=document.removeEventListener.bind(document)
        document.addEventListener=(type,fn,options)=>{
          if(type!=='click')return add(type,fn,options)
          if(!wrappers.has(fn))wrappers.set(fn,function(e){fired++;return fn.call(this,e)})
          return add(type,wrappers.get(fn),options)
        }
        document.removeEventListener=(type,fn,options)=>{
          if(type!=='click'||!wrappers.has(fn))return remove(type,fn,options)
          const f=wrappers.get(fn);wrappers.delete(fn);return remove(type,f,options)
        }
        window.metric=()=>({active:wrappers.size,fired})
      })
      await page.route('**/*',r=>{
        const url=r.request().url()
        if(url==='https://comments.test/')return r.fulfill({contentType:'text/html; charset=utf-8',body:'<style>.ui-popover-menu{padding:8px} svg{width:12px;height:12px}</style><button id="outside">outside</button><div id="app"></div><script src="/probe.js"></script>'})
        if(url==='https://comments.test/probe.js')return r.fulfill({contentType:'application/javascript; charset=utf-8',body:code})
        unexpected.push(url);return r.abort()
      })
      await page.goto('https://comments.test/')
      return page
    }
    if (pagination) {
      await require('./comment-reply-pagination.cjs').verify({setup,before,mode,unexpected,pageErrors})
      return
    }
    const metric=p=>p.evaluate(()=>window.metric())
    const show=(p,ids,admin=false)=>p.evaluate(([ids,admin])=>window.fx.show(ids,admin),[ids,admin])
    const toggle=(p,id)=>p.locator('section[data-id="'+id+'"]').getByRole('button',{name:'shared.community.comment.more'}).first()
    const panels=p=>p.locator('.ui-popover-menu')
    const flush=p=>p.evaluate(()=>new Promise(r=>setTimeout(r,0)))
    const p=await setup()
    await show(p,Array.from({length:90},(_,i)=>1+i))
    await p.waitForFunction(()=>window.fx.calls.length===100)
    await flush(p)
    const settled=(await metric(p)).active
    assert.equal(settled,before?100:0)
    const f=(await metric(p)).fired
    await p.locator('#outside').click()
    const idleCallbacks=(await metric(p)).fired-f
    assert.equal(idleCallbacks,before?100:0)
    await toggle(p,2).click()
    assert.equal(await panels(p).count(),1)
    assert.equal((await metric(p)).active,before?100:1)
    await panels(p).click({position:{x:1,y:1}})
    assert.equal(await panels(p).count(),1) // clicks in padding are not outside
    await toggle(p,3).click()
    assert.equal(await panels(p).count(),1)
    assert.equal(await p.locator('section[data-id="3"] .ui-popover-menu').count(),1)
    await p.locator('#outside').click()
    assert.equal(await panels(p).count(),0)
    await p.getByRole('button',{name:'shared.community.detail.more',exact:true}).click()
    await p.waitForFunction(()=>window.fx.calls.length===102)
    assert.ok(await p.getByText('Comment 111',{exact:true}).isVisible())
    const calls=await p.evaluate(()=>window.fx.calls)
    assert.deepEqual(calls.filter(x=>x[1]===1),[[42,1,1,10],[42,1,2,10]])
    assert.ok(calls.every(x=>x[0]===42&&x[3]===10))
    await toggle(p,2).click()
    assert.ok(await panels(p).getByText('shared.community.list.delete').isVisible()) // own comment
    await panels(p).getByText('shared.community.detail.askAi').click()
    assert.equal(await panels(p).count(),0)
    assert.deepEqual(await p.evaluate(()=>window.fx.routes),[{path:'/student/assistant',query:{q:'【评论内容】Comment 2'}}])
    await show(p,[4],true)
    await toggle(p,4).click()
    assert.ok(await panels(p).getByText('admin.moderation.block').isVisible())
    assert.equal(await panels(p).getByText('shared.community.detail.askAi').count(),0)
    await show(p,[])
    assert.equal((await metric(p)).active,0)
    assert.deepEqual(await p.evaluate(()=>window.fx.errors),[])
    await p.close()
    const d=await setup()
    await show(d,[500])
    await d.waitForFunction(()=>window.fx.calls.length===1)
    await toggle(d,500).click()
    assert.equal(await panels(d).count(),1)
    await d.locator('#outside').click()
    const delayedOpen=await panels(d).count()
    assert.equal(delayedOpen,before?1:0)
    if(!before)await toggle(d,500).click() // unmount with open menu in both variants
    await show(d,[])
    await d.evaluate(()=>window.fx.resolve());await flush(d)
    const leaked=(await metric(d)).active
    assert.equal(leaked,before?1:0)
    assert.deepEqual(await d.evaluate(()=>window.fx.errors),[])
    await d.close()
    const e=await setup()
    await show(e,[501])
    if(before) await e.waitForFunction(()=>window.fx.errors.length===1)
    else await e.getByRole('button',{name:'common.retry',exact:true}).waitFor()
    await toggle(e,501).click();await e.locator('#outside').click()
    const failedOpen=await panels(e).count()
    assert.equal(failedOpen,before?1:0)
    assert.deepEqual(await e.evaluate(()=>window.fx.errors),before?['expected synthetic reply read error']:[])
    assert.deepEqual(unexpected,[]);assert.deepEqual(pageErrors,[])
    console.log(JSON.stringify({mode,settled,idleCallbacks,openWhileReadPendingAfterOutsideClick:delayedOpen,leakedAfterDelayedUnmount:leaked,openAfterFailedReadAndOutsideClick:failedOpen,replyReadsIncludingLoadMore:calls.length,unexpectedRequests:unexpected.length,pageErrors:pageErrors.length}))
  } finally {if(browser)await browser.close();await fs.rm(dir,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1})
