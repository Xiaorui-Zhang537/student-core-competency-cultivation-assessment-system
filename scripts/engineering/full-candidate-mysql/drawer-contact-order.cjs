// node drawer-contact-order.cjs <production-dist> [--before]
// Synthetic teacher; both courses are theirs. All HTTP is intercepted.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const origin = 'http://127.0.0.1:39841'
const dist = path.resolve(process.argv[2])
const before = process.argv.includes('--before')
const groups = ['Alfa', 'Bravo'].map((username, i) => ({
  courseId: 25+i, courseTitle: 'Course '+(25+i), students: [{ id: 41+i, username }]
}))
const recent = groups.map(g => ({
  id: 100+g.students[0].id, peerId:g.students[0].id, peerUsername:g.students[0].username,
  courseId:g.courseId, lastContent:'Recent message', unread:0
}))
const paged = items => ({items,total:items.length,page:1,size:100,totalPages:1})
const gate = () => { let open; const promise = new Promise(ok=>{ open=ok }); return {open,promise} }
const timeout = (gate,msg) => Promise.race([gate.promise,new Promise((_,bad)=>{const t=setTimeout(()=>bad(Error(msg)),10000);t.unref()})])
async function run(browser, pending) {
  const page = await browser.newPage({viewport:{width:1440,height:1050},serviceWorkers:'block'})
  const first = gate(), releaseA = gate(), second = gate(), releaseB = gate()
  const errors = []
  let armed = false, aggregateCount = 0
  try {
    page.on('pageerror',err=>errors.push(err.message))
    await page.addInitScript(() => {
      localStorage.setItem('token','fixture');localStorage.setItem('locale','zh-CN')
      const open = XMLHttpRequest.prototype.open
      window.finishedContacts = 0
      XMLHttpRequest.prototype.open = function(method,url,...args) {
        if(new URL(url,location.href).pathname==='/api/teachers/contacts')
          this.addEventListener('loadend',()=>window.finishedContacts++,{once:true})
        return open.call(this,method,url,...args)
      }
    })
    await page.route('**/*',async route=>{
      const u = new URL(route.request().url()), s=u.pathname
      if(u.origin!==origin)return route.abort()
      if(!s.startsWith('/api/'))return route.fulfill({path:path.join(dist,path.extname(s)?s:'index.html')}).catch(()=>route.abort())
      const ok = data=>route.fulfill({json:{code:200,data}})
      if(s==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Teacher'})
      if(s==='/api/chat/conversations/my')return ok(paged(recent))
      if(s==='/api/notifications/my')return ok(paged([]))
      if(s==='/api/chat/messages'){
        const peer=u.searchParams.get('peerId')
        return ok(paged([{id:1000+Number(peer),senderId:peer,recipientId:'12',content:'Message '+peer,createdAt:'2026-02-03T08:02:00Z'}]))
      }
      if(s==='/api/teachers/contacts'){
        if(armed){const n=++aggregateCount
          if(n===1){first.open();await releaseA.promise}
          if(n===2){second.open();if(pending)await releaseB.promise}
        }
        return ok({groups})
      }
      return ok(/unread.*count/.test(s)?0:[])
    })
    const dialog=page.getByRole('dialog'), btn=name=>page.getByRole('button',{name,exact:true})
    const row=name=>dialog.locator('.chatlist-surface').getByText(name,{exact:true}).locator('xpath=ancestor::button[1]')
    const completed=async n=>{
      await page.waitForFunction(n=>window.finishedContacts>=n,n)
      await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
    }
    await page.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'})
    await page.waitForFunction(()=>window.__chat.contactGroups.length===2&&!window.__chat.loadingLists)
    const closedCount=await page.evaluate(()=>window.finishedContacts)
    await btn('聊天').click();await dialog.waitFor();await completed(closedCount+1)
    const initial=await page.evaluate(()=>window.finishedContacts);armed=true
    await row('Alfa').click();await timeout(first,'No A contacts request')
    await row('Bravo').click();await timeout(second,'No B contacts request')
    if(pending){
      releaseA.open();await completed(initial+1)
      assert.equal(await page.evaluate(()=>window.__chat.loadingLists),!before)
      releaseB.open()
    }else{
      await completed(initial+1)
      assert.deepEqual(await page.evaluate(()=>window.__chat.contactGroups.map(x=>x.courseId)),['26'])
      releaseA.open()
    }
    await completed(initial+2);await btn('联系人').click()
    const text=await dialog.locator('.chatlist-surface').innerText()
    const state=await page.evaluate(()=>({peer:String(window.__chat.peerId),people:window.__chat.contacts.map(p=>p.name)}))
    assert.equal(state.peer,'42');assert.equal(text,before&&!pending?'Course 25\nAlfa':'Course 26\nBravo')
    assert.deepEqual(state.people,before?(pending?['Alfa','Bravo']:['Bravo','Alfa']):['Bravo'])
    assert.equal(aggregateCount,2);assert.deepEqual(errors,[])
    console.log(pending?'A finished while B pending':'A finished after B',JSON.stringify({text,state,aggregateCount}))
  }finally{releaseA.open();releaseB.open();await page.close()}
}
;(async()=>{
  const executablePath=process.env.CHROMIUM_EXECUTABLE
  const binary=!executablePath&&(await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(executablePath?{executablePath,headless:true,args:['--no-sandbox']}:{executablePath:await binary.executablePath(),args:binary.args,headless:true})
  try{await run(browser,false);await run(browser,true)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
