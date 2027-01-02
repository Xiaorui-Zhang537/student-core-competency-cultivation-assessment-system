// Exercise the real drawer with a mapper-shaped descending page and a legacy fallback page.
// No server, accounts or outside requests; even the two failed send attempts are intercepted.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert(['before','after'].includes(mode))
const origin = 'http://127.0.0.1:39673', now = '2026-12-29T04:07:00.000Z'
const pageOf = items => ({items, total:items.length, page:1, size:100, totalPages:1})
const row = (name, date, i) => ({id:1000+i, content:name, senderId:i%3===0?12:41, createdAt:date})
let time = Date.parse('2026-12-27T15:58:00.000Z') // Sun 23:58 in HK
const chronological = Array.from({length:100}, (_,i) => {
  if(i===80)time=Date.parse('2026-12-28T16:02:00.000Z')
  else if(i)time+=i===3?300000:i===4?300001:i===5?0:60000
  return row('Message '+i,new Date(time).toISOString(),i)
})
const full = chronological.slice().reverse()
const sorted = chronological.slice();[sorted[4], sorted[5]]=[sorted[5], sorted[4]]
const fullDividers = {0:'2026-12-27 23:58',2:'昨天 00:00',5:'昨天 00:10',80:'今天 00:02'}
const expectedFull = sorted.flatMap(m => {
  const label=fullDividers[Number(m.content.slice(8))]
  return [...(label?['D:'+label]:[]),'M:'+m.content]
})
// Equal timestamps keep wire order. Invalid dates produce a blank label, while
// epoch zero and missing timestamps follow their distinct pre-existing paths.
const edges = [
  row('Pre epoch','1969-12-31T23:59:00Z',0),row('Epoch','1970-01-01T00:00:00Z',1),
  row('Same B','2026-12-28T15:58:00Z',3),row('Invalid','not-a-date',2),
  row('Over five','2026-12-28T16:10:00.001Z',7),row('Same A','2026-12-28T15:58:00Z',4),
  row('Exact five','2026-12-28T16:05:00Z',6),row('Midnight','2026-12-28T16:00:00Z',5),
  row('Missing',undefined,8)
]
const expectedEdges=[
  'D:1970-01-01 07:59','M:Pre epoch','M:Epoch','D:昨天 23:58','M:Same B','D:','M:Invalid',
  'D:昨天 23:58','M:Same A','D:今天 00:00','M:Midnight','M:Exact five',
  'D:今天 00:10','M:Over five','D:今天 12:07','M:Missing'
]
const frame = p=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
const gate=()=>{let release;const promise=new Promise(r=>{release=r});return{release,promise}}
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')
async function run(browser, fallback) {
  const rows=fallback?edges:full, expected=fallback?expectedEdges:expectedFull
  const p=await browser.newPage({locale:'en-GB',timezoneId:'Asia/Hong_Kong',viewport:{width:1440,height:1050},serviceWorkers:'block'})
  const errors=[], unexpected=[], reads=[], sends=[], release=gate()
  p.setDefaultTimeout(12000)
  try{
    p.on('pageerror',e=>errors.push(e.message))
    await p.addInitScript(({tags,instant})=>{
      localStorage.setItem('token','fixture');localStorage.setItem('locale','zh-CN')
      const set=new Set(tags)
      window.fixtureNow=Date.parse(instant)
      window.taggedParses=0
      window.Date=new Proxy(Date,{construct(t,args,n){
        if(args.length===1&&typeof args[0]==='string'&&set.has(args[0]))++window.taggedParses
        return Reflect.construct(t,args.length?args:[window.fixtureNow],n)
      }})
      window.EventSource=class{addEventListener(){}close(){}}
    },{tags:rows.map(r=>r.createdAt).filter(Boolean),instant:now})
    await p.routeWebSocket('**/*',ws=>ws.close())
    await p.route('**/*',async r=>{
      const q=r.request(),u=new URL(q.url()),k=u.pathname,m=q.method()
      const stop=()=>{unexpected.push(m+' '+k);return r.abort()}
      if(u.origin!==origin)return stop()
      if(k==='/fixture-avatar.png' || k==='/new-avatar.png')return r.fulfill({contentType:'image/png',body:png})
      if(!k.startsWith('/api/')){
        const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return m==='GET'&&file.startsWith(dist+path.sep)?r.fulfill({path:file}).catch(()=>r.abort()):stop()
      }
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(m==='PUT'&&k==='/api/chat/conversations/141/read')return ok({})
      if(m==='POST'&&k==='/api/chat/messages'&&!fallback){
        const payload=q.postDataJSON()
        sends.push(payload);await release.promise
        return r.fulfill({status:422,json:{code:422,message:'Synthetic failure'}})
      }
      if(m!=='GET')return stop()
      if(k==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Teacher'})
      if(k==='/api/chat/conversations/my')return ok(pageOf([{id:141,peerId:41,peerUsername:'Synthetic Peer',peerAvatar:origin+'/fixture-avatar.png',courseId:25,lastContent:'Recent'}]))
      if(k==='/api/teachers/contacts')return ok({groups:[{courseId:25,courseTitle:'Course 25',students:[{id:41,username:'Synthetic Peer',avatar:origin+'/fixture-avatar.png'}]}]})
      if(k==='/api/notifications/my')return ok(pageOf([]))
      if(k==='/api/chat/messages'){
        assert.equal(u.searchParams.get('peerId'),'41');assert.equal(u.searchParams.get('size'),'100');assert.equal(u.searchParams.get('page'),'1')
        const course=u.searchParams.get('courseId');reads.push(course)
        return ok(pageOf(fallback&&course==='25'?[]:rows))
      }
      return ok(/unread.*count/.test(k)?0:[])
    })
    await p.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'})
    await p.waitForFunction(()=>window.__chat?.recentConversations?.length===1&&!window.__chat.loadingLists)
    await p.getByRole('button',{name:'聊天',exact:true}).click()
    const dialog=p.getByRole('dialog')
    await dialog.locator('.chatlist-surface').getByText('Synthetic Peer',{exact:true}).click()
    const pane=dialog.locator('.space-y-3.no-scrollbar')
    await pane.getByText(rows[0].content,{exact:true}).waitFor({state:'attached'})
    const snapshot=()=>pane.evaluate(el=>Array.from(el.children).map(c=>{
      const bubble=c.querySelector('.whitespace-pre-wrap')
      return bubble?'M:'+bubble.textContent:'D:'+c.textContent.trim()
    }))
    assert.deepEqual(await snapshot(),expected)
    await frame(p)
    const initial=await p.evaluate(()=>window.taggedParses)
    if(mode==='after')assert.equal(initial,fallback?16:200)
    else assert(initial>(fallback?40:450),initial)
    const beforeAvatar=await pane.locator('.glass-bubble-peer').count()
    assert.equal(beforeAvatar,rows.filter(r=>r.senderId===41).length)
    const avatars=src=>pane.locator('img[src="'+origin+src+'"]').count()
    assert.equal(await avatars('/fixture-avatar.png'),beforeAvatar)
    // Same peer acquires a new avatar without replacing the conversation or messages.
    await p.evaluate(nextDay=>{
      if(nextDay)window.fixtureNow+=86400000
      window.__chat.peerAvatar=location.origin+'/new-avatar.png'
    },fallback)
    await frame(p);assert.equal(await avatars('/new-avatar.png'),beforeAvatar)
    const afterAvatar=fallback?expected.map(v=>v.replace('D:昨天 ','D:2026-12-28 ').replace('D:今天 ','D:昨天 ')):expected
    assert.deepEqual(await snapshot(),afterAvatar)
    const avatarDelta=await p.evaluate(prev=>window.taggedParses-prev,initial)
    if(mode==='after')assert.equal(avatarDelta,0);else assert(avatarDelta>rows.length,avatarDelta)
    if(!fallback){
      // Hold only local synthetic POSTs, then fail both the course and no-course
      // attempts to exercise pending -> failed without replacing the original page.
      await dialog.locator('textarea').fill('Synthetic pending')
      await dialog.getByRole('button',{name:'发送',exact:true}).click()
      const pending=pane.getByText('Synthetic pending',{exact:true}).locator('xpath=ancestor::div[contains(@class,"group")][1]')
      await pending.getByText('...',{exact:true}).waitFor()
      assert.deepEqual(await snapshot(),[...expected,'D:今天 12:07','M:Synthetic pending'])
      release.release()
      await pending.getByText('!',{exact:true}).waitFor()
      assert.deepEqual(await snapshot(),[...expected,'D:今天 12:07','M:Synthetic pending'])
      assert.deepEqual(sends,[{recipientId:41,content:'Synthetic pending',relatedType:'course',relatedId:25},{recipientId:41,content:'Synthetic pending'}])
    }
    assert.deepEqual(reads,fallback?['25',null]:['25']);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode,fallback,rows:rows.length,initial,avatarDelta,reads,syntheticPosts:sends.length,
      timelineSha256:crypto.createHash('sha256').update(JSON.stringify(expected)).digest('hex')}))
  }finally{release.release();await p.close()}
}
;(async()=>{
  const executablePath=process.env.CHROMIUM_EXECUTABLE
  const binary=!executablePath&&(await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(executablePath?{executablePath,args:['--no-sandbox'],headless:true}:{executablePath:await binary.executablePath(),args:binary.args,headless:true})
  try{await run(browser,false);await run(browser,true)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
