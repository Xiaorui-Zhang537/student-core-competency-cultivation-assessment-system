// Invoked by comment-menu-listeners.cjs FRONTEND_ROOT before|after pagination.
// The same production Thread, recursive child components and real Buttons are mounted.
const assert = require('node:assert/strict')
exports.stubs = {
  '@/stores/community':'export const useCommunityStore=()=>({postComment:async(postId,content,parentId)=>window.fx.posts.push([postId,content,parentId]),deleteComment:async(id,postId)=>window.fx.deletes.push([id,postId])})',
  '@/stores/ui':'export const useUIStore=()=>({showNotification(){}})',
  '@/components/ui/inputs/GlassTextarea.vue':"import{h}from'vue';export default {props:['modelValue'],emits:['update:modelValue'],setup(p,{emit}){return ()=>h('textarea',{value:p.modelValue,onInput:e=>emit('update:modelValue',e.target.value)})}}",
}
exports.readBoundary = `
const pending=[]
Object.assign(window.fx,{
  posts:[], deletes:[], pending,holdReset:false,initialTotals:{},
  settle(id,page,ids,total,fail=false){
    const x=pending.find(q=>q.id===id&&q.page===page&&!q.done)
    if(!x)throw new Error('no pending '+id+':'+page)
    x.done=true
    if(fail)x.reject(new Error('synthetic reply read failure'))
    else x.resolve({items:ids.map(comment),total})
  },
  read(post,q){
    calls.push([post,q.parentId,q.page,q.size])
    const {parentId:id,page}=q
    if(id!==1&&id!==2)return {items:[],total:0}
    if(page===1&&!(this.holdReset&&id===1))return {items:Array.from({length:10},(_,i)=>comment(id*100+i+1)),total:this.initialTotals[id]??21}
    return new Promise((resolve,reject)=>pending.push({id,page,resolve,reject,done:false}))
  }
})
`
exports.verify=async function({setup,before,mode,unexpected,pageErrors}){
  const anchor=(p,id)=>p.locator('section[data-id="'+id+'"]')
  const more=(p,id)=>anchor(p,id).getByRole('button',{name:'shared.community.detail.more',exact:true})
  const matching=(p,id,page)=>p.evaluate(([id,page])=>fx.calls.filter(x=>x[1]===id&&x[2]===page).length,[id,page])
  const count=(p,id,n)=>anchor(p,id).getByText('Comment '+n,{exact:true}).count()
  const ticks=p=>p.evaluate(()=>new Promise(r=>setTimeout(r,0)))
  async function start(ids=[1],initialTotals={}){
    const p=await setup()
    await p.evaluate(([ids,totals])=>{fx.initialTotals=totals;return fx.show(ids)},[ids,initialTotals])
    for(const id of ids)await more(p,id).waitFor()
    return p
  }
  async function clicks(p,id,n){
    await more(p,id).evaluate((el,n)=>{for(let i=0;i<n;i++)el.click()},n)
    await ticks(p)
  }
  async function settle(p,id,page,ids,total,fail=false){
    await p.evaluate(args=>fx.settle(...args),[id,page,ids,total,fail]);await ticks(p)
  }
  // Three same-turn activations; a sibling can load independently.
  const a=await start([1,2],{2:11})
  await clicks(a,1,3);await clicks(a,2,1)
  const second=await matching(a,1,2)
  assert.equal(second,before?3:1);assert.equal(await matching(a,2,2),1)
  assert.equal(await more(a,1).isDisabled(),!before)
  await settle(a,2,2,[211],11);assert.equal(await count(a,2,211),1)
  for(let i=0;i<second;i++)await settle(a,1,2,[111,112,113,114,115,116,117,118,119,120],21)
  const copies=await count(a,1,111)
  assert.equal(copies,before?3:1)
  assert.equal(await more(a,1).count(),before?0:1)
  if(!before){
    await clicks(a,1,1);assert.equal(await matching(a,1,3),1)
    await settle(a,1,3,[121],21);assert.equal(await count(a,1,121),1)
    assert.equal(await more(a,1).count(),0)
  }
  assert.deepEqual(await a.evaluate(()=>fx.errors),[])
  await a.close()
  // Failed active pagination leaves the existing rows and same page retryable.
  const b=await start([1],{1:11})
  await clicks(b,1,1);await settle(b,1,2,[],0,true)
  assert.deepEqual(await b.evaluate(()=>fx.errors),before?['synthetic reply read failure']:[])
  assert.equal(await count(b,1,101),1)
  const retry=before?more(b,1):anchor(b,1).getByRole('button',{name:'common.retry',exact:true})
  assert.ok(await retry.isEnabled());await retry.click();await ticks(b);assert.equal(await matching(b,1,2),2)
  await settle(b,1,2,[111],11);assert.equal(await count(b,1,111),1)
  assert.equal(await more(b,1).count(),0)
  await b.close()
  // Real submit handler; store write and notice are in-memory only.
  // An old page may settle either before or after the newer page-one refresh.
  const outcomes=[]
  for(const phase of ['before-reset','after-reset','stale-error']){
    const c=await start()
    await clicks(c,1,1)
    await c.evaluate(()=>fx.holdReset=true)
    await anchor(c,1).getByRole('button',{name:'shared.community.detail.reply',exact:true}).first().click()
    await anchor(c,1).locator('textarea').fill('fixture only')
    await anchor(c,1).getByRole('button',{name:'shared.community.detail.postComment',exact:true}).click()
    await c.waitForFunction(()=>fx.pending.some(x=>x.page===1))
    assert.deepEqual(await c.evaluate(()=>fx.posts),[[42,'fixture only',1]])
    if(phase==='before-reset'){
      await settle(c,1,2,[111],11)
      assert.equal(await count(c,1,111),before?1:0)
      if(!before)assert.ok(await more(c,1).isDisabled())
    }
    await settle(c,1,1,[180,181],2)
    if(phase!=='before-reset')await settle(c,1,2,[111],11,phase==='stale-error')
    assert.equal(await count(c,1,180),1)
    const obsolete=await count(c,1,111),errors=await c.evaluate(()=>fx.errors)
    assert.equal(obsolete,before&&phase==='after-reset'?1:0)
    assert.deepEqual(errors,before&&phase==='stale-error'?['synthetic reply read failure']:[])
    assert.deepEqual(await c.evaluate(()=>fx.calls.filter(x=>x[1]===1)),[[42,1,1,10],[42,1,2,10],[42,1,1,10]])
    outcomes.push({phase,obsolete,staleErrors:errors.length})
    await c.close()
  }
  // Deleting an existing child while the next page is pending uses its original write
  // arguments and removes only that child. No real write/browsing network is available.
  const d=await start()
  await d.evaluate(()=>fx.holdReset=true)
  await clicks(d,1,1)
  await d.evaluate(()=>window.confirm=()=>true)
  const child=d.getByText('Comment 101',{exact:true}).locator('xpath=ancestor::div[@class="flex-1"][1]')
  await child.getByRole('button',{name:'shared.community.comment.more',exact:true}).click()
  await child.getByRole('button',{name:'shared.community.list.delete',exact:true}).click()
  await d.waitForFunction(()=>fx.deletes.length===1)
  assert.deepEqual(await d.evaluate(()=>fx.deletes),[[101,42]])
  await d.waitForFunction(()=>fx.pending.some(x=>x.page===1))
  // The original page two is now obsolete. Preserve accepted survivors while
  // the corrected first page (all ten remaining children) is outstanding.
  await settle(d,1,2,[899],11)
  assert.equal(await count(d,1,899),0);assert.equal(await count(d,1,111),0)
  assert.equal(await count(d,1,101),0);assert.equal(await count(d,1,102),1)
  await settle(d,1,1,Array.from({length:10},(_,i)=>i+102),10)
  assert.deepEqual(await d.evaluate(()=>fx.calls.filter(x=>x[1]===1)),[[42,1,1,10],[42,1,2,10],[42,1,1,10]])
  assert.equal(await count(d,1,101),0);assert.equal(await count(d,1,102),1)
  assert.equal(await count(d,1,111),1);assert.equal(await more(d,1).count(),0)
  assert.deepEqual(await d.evaluate(()=>fx.errors),[])
  await d.close()
  // Replace the keyed comment: a stale error must not reach the active view.
  const u=await start();await clicks(u,1,1)
  await u.evaluate(()=>fx.show([2]));await more(u,2).waitFor()
  await settle(u,1,2,[],0,true)
  const unmountErrors=await u.evaluate(()=>fx.errors)
  assert.deepEqual(unmountErrors,before?['synthetic reply read failure']:[])
  assert.equal(await count(u,2,201),1)
  await u.close()
  assert.deepEqual(unexpected,[]);assert.deepEqual(pageErrors,[])
  console.log(JSON.stringify({mode,secondPageReads:second,copiesPerReply:copies,independentSibling:true,activeFailureRetry:true,childDeletion:true,unmountErrors:unmountErrors.length,outcomes,pageErrors:0,unexpectedRequests:0}))
}
