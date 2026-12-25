// Real center filters, pagination, confirmation and retry. Every request is intercepted.
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir, mode, ...args] = process.argv.slice(2)
assert(['before','after'].includes(mode))
const dist = path.resolve(dir), after = mode === 'after', origin = 'http://127.0.0.1:39347'
const gate = () => { let open; const wait = new Promise(r => { open = r }); return {wait, open} }
const row = (id,isRead=false) => ({id:String(id),content:'row '+id,title:'Fixture',type:'system',priority:'normal',isRead})
async function run(browser, kind) {
 const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce'})
 page.setDefaultTimeout(15000)
 const n = kind==='empty'?1:kind==='shrink-twice'?21:kind==='keep-last'?12:11
 const server = Array.from({length:n},(_,i)=>row(i+1)).concat(row(99,true))
 const pages = [], writes = [], errors = [], delayed = gate(), second = gate(), writeGate = gate()
 const last = ['last','keep-last','corrected-retry','shrink-twice'].includes(kind)
 let secondHold = false, shrank = false, committed = false, hold = ['filter','session','sse','sse-delete','sse-burst','overlap'].includes(kind), fail = kind.includes('retry')
 try {
  await page.addInitScript(()=>{
   localStorage.setItem('token','receipt-fixture'); localStorage.setItem('locale','zh-CN')
   window.EventSource = class {
    handlers = {}; addEventListener(k,fn){this.handlers[k]=fn;if(k==='stats')window.fixtureStream=this}
    get [Symbol.toStringTag](){return 'EventSource'} close(){}
   }
  })
  page.on('pageerror',e=>errors.push(e.message)); page.on('dialog',d=>d.accept())
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),p=url.pathname
   if(url.origin!==origin)return route.abort()
   const ok=data=>route.fulfill({json:{code:200,data}})
   if(r.method()!=='GET'){
    const match=p.match(/^\/api\/notifications\/(\d+)$/)
    assert(match);assert.equal(r.method(),'DELETE');writes.push(match[1])
    if(kind==='pending-filter')await writeGate.wait
    const i=server.findIndex(v=>v.id===match[1]);assert(i>=0);server.splice(i,1);committed=true
    return ok(null)
   }
   if(!p.startsWith('/api/')){
    const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
    return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
   }
   if(p==='/api/users/profile')return ok({id:'12',role:'STUDENT',username:'Fixture'})
   if(p==='/api/notifications/my'){
    const q=Object.fromEntries(url.searchParams);pages.push(q)
    if(kind==='shrink-twice' && committed && q.page==='2' && !shrank){server.splice(10,10);shrank=true}
    const rows=server.filter(v=>(!q.isRead||String(v.isRead)===q.isRead)&&(!q.type||q.type===v.type)&&(!q.priority||q.priority===v.priority))
    const pg=+q.page,size=+q.size
    const data={items:rows.slice((pg-1)*size,pg*size).map(v=>({...v})),page:pg,size,total:rows.length,totalPages:Math.ceil(rows.length/size)}
    if(committed&&hold){hold=false;await delayed.wait}
    else if(committed&&secondHold){secondHold=false;await second.wait}
    if(committed&&fail&&(kind!=='corrected-retry'||pg===1)){fail=false;return route.fulfill({status:503,json:{message:'unavailable'}})}
    return ok(data)
   }
   return ok(p.endsWith('/count')||p.endsWith('/stats')?{unreadCount:server.filter(r=>!r.isRead).length}:{})
  })
  const center=page.locator('.notification-center'),items=center.locator('.notification-item'),cards=items.locator('.notification-content')
  const selects=center.locator('.notification-header .ui-pill--select'),alert=center.getByRole('alert'),empty=center.locator('.empty-state')
  const total=center.locator('.notification-list span.whitespace-nowrap').filter({hasText:/^共/})
  const listReq=r=>new URL(r.url()).pathname==='/api/notifications/my'
  const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const next=()=>page.waitForEvent('requestfinished',listReq)
  async function choose(el,name){await el.click();const done=next();await page.locator('.ui-popover-menu').getByRole('button',{name,exact:true}).click();await done;await settle()}
  await page.goto(origin+'/student/notifications',{waitUntil:'networkidle'})
  await page.addStyleTag({content:'*,*::before,*::after{animation:none!important;transition:none!important;backdrop-filter:none!important}'})
  await choose(selects.nth(0),'系统');await choose(selects.nth(1),'未读');await choose(selects.nth(2),'普通')
  if(kind!=='empty')await choose(center.locator('.notification-list .ui-pill--select'),'10')
  if(last){const done=next();await center.locator('button.pg-btn').nth(kind==='shrink-twice'?3:2).click();await done;await settle()}
  const start=pages.length,q=pages.at(-1);const firstId=kind==='shrink-twice'?'21':last?'11':'1'
  const deleted=page.waitForRequest(r=>r.method()==='DELETE')
  const heldQuery=hold&&after?page.waitForRequest(listReq):undefined
  await items.first().getByTitle('删除',{exact:true}).click();await deleted
  if(kind==='pending-filter'){await choose(selects.nth(1),'已读');writeGate.open()}
  if(heldQuery)await heldQuery
  if(kind==='filter'){await choose(selects.nth(1),'已读');const done=next();delayed.open();await done}
  if(kind==='session'){await page.evaluate(()=>localStorage.setItem('token','replacement'));const done=next();delayed.open();await done}
  if(kind==='sse'||kind==='sse-burst'){
   server.unshift(row(77));await page.evaluate(v=>window.fixtureStream.handlers.new(new MessageEvent('new',{data:JSON.stringify(v)})),row(77))
   secondHold=kind==='sse-burst'
   const fresh=page.waitForRequest(listReq);delayed.open();await fresh
   if(kind==='sse-burst'){
    server.unshift(row(78));await page.evaluate(v=>window.fixtureStream.handlers.new(new MessageEvent('new',{data:JSON.stringify(v)})),row(78))
    second.open();await alert.waitFor();assert.equal(pages.length,start+2);assert.equal(await total.count(),0)
    const done=next();await alert.getByRole('button',{name:'重试'}).click();await done
   }
  }
  if(kind==='sse-delete'){
   const i=server.findIndex(v=>v.id==='2');server.splice(i,1)
   await page.evaluate(()=>window.fixtureStream.handlers.delete(new MessageEvent('delete',{data:JSON.stringify({id:'2'})})))
   const fresh=page.waitForRequest(listReq);delayed.open();await fresh
  }
  if(kind==='overlap'){
   const done=next();await items.filter({hasText:'row 2'}).getByTitle('删除',{exact:true}).click();await done;await settle()
   const old=next();delayed.open();await old
  }
  if(kind.includes('retry')||kind==='shrink-twice'){await alert.waitFor();assert.deepEqual(writes,[firstId]);assert.equal(await total.count(),0);assert.equal(await empty.count(),0);const done=next();await alert.getByRole('button',{name:'重试'}).click();await done}
  if(!after){await page.getByText('通知已删除',{exact:true}).waitFor();await settle();assert.equal(await items.count(),last?0:9);assert.equal(await total.innerText(),'共 11 条');assert.equal(pages.length,start)}
  else if(kind==='session'){await settle();assert.equal(await items.count(),9);assert.equal(await alert.count(),0)}
  else if(kind==='empty'){await empty.waitFor();assert.equal(await items.count(),0);assert.equal(await center.locator('.pg-current').innerText(),'1')}
  else {
   const read=kind==='filter'||kind==='pending-filter', remaining=read?1:['overlap','sse-delete'].includes(kind)?9:kind==='sse-burst'?12:kind==='sse'?11:kind==='shrink-twice'?10:n-1
   await total.filter({hasText:new RegExp('^共 '+remaining+' 条$')}).waitFor()
   await settle();assert.equal(await center.locator('.pg-current').innerText(),kind==='keep-last'?'2':'1')
   const expected=read?['row 99']:server.filter(v=>!v.isRead).slice(kind==='keep-last'?10:0,kind==='keep-last'?20:10).map(v=>v.content)
   assert.deepEqual(await cards.allTextContents().then(xs=>xs.map(v=>v.trim())),expected)
  }
  if(after){
   const expectedPages=kind==='last'?['2','1']:kind==='shrink-twice'?['3','2','2','1']:kind==='corrected-retry'?['2','1','1']:kind==='keep-last'?['2']:
      kind==='sse-burst'?['1','1','1']:['sse','sse-delete','retry','filter','pending-filter','overlap'].includes(kind)?['1','1']:['1']
   assert.deepEqual(pages.slice(start).map(q=>q.page),expectedPages)
   pages.slice(start).forEach((got,i)=>assert.deepEqual(got,{...q,page:expectedPages[i],isRead:kind==='pending-filter'||(kind==='filter'&&i===1)?'true':q.isRead}))
  }
  assert.deepEqual(writes,kind==='overlap'?[firstId,'2']:[firstId]);assert.deepEqual(errors,[])
  console.log('PASS',mode,kind,JSON.stringify({readPages:pages.slice(start).map(q=>q.page),writes,rows:await items.count(),total:await total.allTextContents()}))
 } finally {delayed.open();second.open();writeGate.open();await page.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--disable-gpu','--disable-software-rasterizer']})
 try{const cases=after?['first','last','keep-last','empty','retry','corrected-retry','shrink-twice','filter','pending-filter','session','sse','sse-delete','sse-burst','overlap']:['first','last']
 for(const s of args.includes('--smoke')?['first','corrected-retry']:args.length?args:cases)await run(b,s)}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
