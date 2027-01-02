// Real Center click / teleported Bell clicks, local synthetic rows + held read receipts.
// No request reaches a server. Compare transient routes, not merely final URL after both replies.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const [dir,mode,...only]=process.argv.slice(2),dist=path.resolve(dir),after=mode==='after',origin='http://127.0.0.1:39768'
assert(['before','after'].includes(mode))
function gate(){let release;const promise=new Promise(r=>release=r);return {release,promise}}
async function run(b,scenario){
 const [ui,test]=scenario.split(':'),firstBell=ui==='bell'||ui==='bell-center',src='/student/notifications',target=i=>src+'/'+i
 const p=await b.newPage({serviceWorkers:'block',viewport:{width:1400,height:960},reducedMotion:'reduce'})
 p.setDefaultTimeout(18000)
 let bell=firstBell
 const waiters={6:gate(),7:gate()},seen={6:gate(),7:gate()},received={6:gate(),7:gate()}
 const read=new Set(),writes=[],details=[],errors=[],foreign=[],others=[],visited=[]
 const row=id=>({id:String(id),title:'Message '+id,content:'Synthetic row '+id,type:test==='read-post'&&id===6?'post':'system',relatedId:test==='read-post'&&id===6?'61':undefined,priority:'normal',isRead:read.has(id)||test==='read-post',createdAt:'2026-01-01T01:00:00Z'})
 const pathNow=()=>new URL(p.url()).pathname
 const frames=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 try{
   await p.addInitScript(()=>{
     localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US')
     window.EventSource=class{addEventListener(){}removeEventListener(){}close(){}}
   })
   p.on('pageerror',e=>errors.push(e.message));p.on('framenavigated',f=>{if(f===p.mainFrame())visited.push(new URL(f.url()).pathname)})
   await p.routeWebSocket('**/*',s=>s.close())
   await p.route('**/*',async rt=>{
     const req=rt.request(),u=new URL(req.url()),k=u.pathname
     if(u.origin!==origin){foreign.push(u.origin);return rt.abort()}
     if(req.method()==='PUT'&&/^\/api\/notifications\/[67]\/read$/.test(k)){
       const id=Number(k.split('/')[3]);writes.push(id);seen[id].release();await waiters[id].promise
       const refused=(test==='refused'||test==='old-refused')&&id===6
       if(!refused)read.add(id)
       await rt.fulfill({json:refused?{code:409,message:'synthetic refusal'}:{code:200,data:null}}).catch(()=>{});received[id].release();return
     }
     if(req.method()!=='GET'){others.push(req.method()+' '+k);return rt.abort()}
     if(!k.startsWith('/api/')){
       const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return rt.fulfill({path:f}).catch(()=>rt.abort())
     }
     const ok=data=>rt.fulfill({json:{code:200,data}})
     if(k==='/api/community/posts/61')return ok({id:61,title:'Synthetic post',content:'Body',authorId:10,authorName:'Fixture',tags:[],createdAt:'2026-01-01T00:00:00Z'})
     if(k==='/api/community/posts/61/comments')return ok({items:[],total:0})
     if(k==='/api/users/profile')return ok({id:10,username:'Fixture',role:'STUDENT'})
     if(k==='/api/notifications/my')return ok({items:[row(6),row(7)],total:2,page:1,size:20,totalPages:1})
     if(k==='/api/notifications/unread/count'||k==='/api/notifications/stats')return ok({unreadCount:2-read.size,totalCount:2})
     if(/^\/api\/notifications\/[67]$/.test(k)){const id=Number(k.split('/')[3]);details.push(id);return ok(row(id))}
     if(k.endsWith('/paged')||k.endsWith('/conversations/my'))return ok({items:[],total:0})
     return ok([])
   })
   await p.goto(origin+src,{waitUntil:'networkidle'})
   const menu=p.locator('.notification-dropdown'),trigger=p.locator('.notification-bell button').first(),center=p.locator('.notification-center')
   const item=id=>(bell?menu:center).locator('.notification-item').filter({hasText:'Synthetic row '+id})
   async function openMenu(){await trigger.click();await menu.waitFor();await item(6).waitFor()}
   async function hit(id,expectWrite=true){
     if(bell)await openMenu()
     await item(id).click()
     if(expectWrite)await Promise.race([seen[id].promise,new Promise((_,rej)=>{const t=setTimeout(()=>rej(Error('receipt not issued '+id)),6500);t.unref()})])
     if(bell)await menu.waitFor({state:'hidden'}) // actual Teleport/document click behavior on the original, too
   }
   const done=async id=>{waiters[id].release();await received[id].promise;await p.waitForLoadState('networkidle');await frames()}
   const at=async k=>{await p.waitForURL(u=>u.pathname===k);if(/^\/student\/notifications\/[67]$/.test(k)&&(after||!details.length))await p.locator('.max-w-3xl').getByText('Synthetic row '+k.split('/').at(-1),{exact:true}).waitFor();if(k===src)await center.waitFor();if(k==='/student/community/post/61')await p.locator('main').getByRole('heading',{name:'Synthetic post',exact:true}).first().waitFor();await p.waitForLoadState('networkidle');assert.equal(pathNow(),k)}
   await hit(6,test!=='read-post')
   if(ui==='center-bell'||ui==='bell-center')bell=!bell
   if(test==='read-post'){
     await at(bell?target(6):'/student/community/post/61');assert.deepEqual(writes,[])
   }else if(test==='a-first'||test==='b-first'||test==='old-refused'){
     await hit(7)
     const aFirst=test!=='b-first',first=aFirst?6:7,last=aFirst?7:6
     await done(first)
     if(after&&aFirst){assert.equal(pathNow(),src);assert(!details.includes(6))}
     else await at(target(first))
     await done(last)
     await at(target(after?7:(aFirst?(bell?7:6):(firstBell?6:7))))
     if(after)assert.deepEqual([...new Set(details)],[7])
     if(after&&test==='old-refused')assert.equal(await p.getByText('Failed to mark as read.',{exact:true}).count(),0)
   }else if(test==='repeat'){
     // A -> B -> A must reuse the first A write. B is still marked if confirmed, but must never open.
     await hit(7);await hit(6,false);await done(7);if(after)assert.equal(pathNow(),src)
     await done(6);if(after){await at(target(6));assert.deepEqual([...new Set(details)],[6])}
   }else if(test==='duplicate'){
     await hit(6,false);await done(6);await at(target(6));assert.deepEqual([...new Set(details)],[6])
   }else if(test==='refused'){
     await done(6);await at(target(6));assert(!read.has(6));assert.deepEqual([...new Set(details)],[6])
   }else if(test==='reopen'){
     assert(bell);await openMenu();await done(6)
     if(after){assert.equal(pathNow(),src);assert(await menu.isVisible());assert.equal(details.length,0)}
     else{await at(target(6));await menu.waitFor({state:'hidden'})}
   }else if(test==='leave'||test==='return'){
     await p.locator('.dock-items button').first().click();await p.waitForURL(u=>u.pathname!==src)
     const elsewhere=pathNow()
     if(test==='return'){await p.goBack();await at(src)}
     await done(6)
     if(after){assert.equal(pathNow(),test==='return'?src:elsewhere);assert.equal(details.length,0)}
     else if(test==='return'||bell)await at(target(6));else assert.equal(pathNow(),elsewhere)
   }else throw Error('unknown '+scenario)
   assert.deepEqual(writes,test==='read-post'?[]:(['a-first','b-first','repeat','old-refused'].includes(test)?[6,7]:[6]))
   assert.deepEqual(errors,[]);assert.deepEqual(foreign,[]);assert.deepEqual(others,[])
   console.log(JSON.stringify({mode,scenario,writes,details,visited,final:pathNow()}))
 }finally{Object.values(waiters).forEach(g=>g.release());await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{for(const s of only.length?only:['center:a-first','center:b-first','center:duplicate','center:refused','center:return','center-bell:a-first','bell-center:b-first','bell:a-first','bell:b-first','bell:reopen','bell:leave','bell:refused','center:read-post','bell:read-post',...(after?['center:repeat','bell:repeat','bell:duplicate','center:old-refused']:[])])await run(b,s)}
 finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
