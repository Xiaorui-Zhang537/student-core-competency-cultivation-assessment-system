// Render the exact dist; all reads are intercepted, all writes and external traffic are rejected.
const assert = require('node:assert/strict'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg, mode] = process.argv.slice(2), after = mode === 'after'
assert(['before', 'after'].includes(mode))
const dist = path.resolve(distArg), origin = 'http://127.0.0.1:39816'
const routes = { STUDENT:'/student/community', TEACHER:'/teacher/community', ADMIN:'/admin/moderation/center' }
const root = '/api/community/', stats = root+'stats'
const card = {id:28,title:'Fixture post 28',category:'学习讨论',authorId:18}
const json = data => ({json:{code:200,data}})
const unavailable = {status:503,json:{message:'Synthetic stats read unavailable'}}
const positive = {total_posts:38,active_members:'9',total_comments:15,today_posts:22,today_active_users:3}
const wait = async (f, msg) => {
  const end = Date.now()+10000
  while (!await f()) { assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,20)) }
}
async function check(browser,role) {
  const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce',viewport:{width:1200,height:850}})
  page.setDefaultTimeout(10000)
  const main = page.locator('main'), area = origin+routes[role], errors=[], blocked=[], held=[], reads=[]
  const heading = text => main.getByRole('heading',{name:text,exact:true})
  const post = heading(card.title), retry = main.getByRole('button',{name:'重新加载统计',exact:true})
  const values = async () => Promise.all(['讨论帖子','社区成员','总评论数','今日活跃'].map(s=>
    main.getByText(s,{exact:true}).locator('../../..').locator('.text-3xl').innerText()))
  const numbers = async expected => assert.deepEqual(await values(),expected.map(String))
  const frames = () => page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
  const getStats = async action => {
    const n=held.length
    await action();await wait(()=>held.length>n,'missing stats GET');return held[n]
  }
  const open = () => getStats(()=>page.goto(area,{waitUntil:'domcontentloaded'}))
  const settle = async (r,resp) => {
    const received = page.waitForResponse(v=>v.request()===r.request())
    await r.fulfill(resp);await (await received).finished();await frames()
  }
  const assertSidebar = async () => {
    await post.waitFor()
    await main.getByText('#Fixture topic',{exact:true}).waitFor()
    await main.getByText('Fixture member',{exact:true}).waitFor()
  }
  const retryOnly = async (resp,expected) => {
    const start=reads.length,r=await getStats(()=>retry.evaluate(button=>{button.click();button.click()}))
    await assertSidebar()
    await settle(r,resp);await numbers(expected)
    assert.deepEqual(reads.slice(start),[stats]);assert.equal(await retry.count(),0)
  }
  try {
    await page.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
    page.on('pageerror',e=>errors.push(e.message));await page.routeWebSocket('**/*',r=>r.close())
    await page.route('**/*',async r=>{
      const req=r.request(),u=new URL(req.url()),k=u.pathname
      if(req.method()!=='GET'||u.origin!==origin){blocked.push([req.method(),k]);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      if(k.startsWith(root))reads.push(k+u.search)
      if(k===stats){assert.equal(u.search,'');held.push(r);return}
      if(k==='/api/users/profile')return r.fulfill(json({id:18,username:'Fixture',role}))
      if(k===root+'posts')return r.fulfill(json({items:[card],total:1}))
      if(k===root+'hot-topics')return r.fulfill(json([{topic:'Fixture topic',postCount:2}]))
      if(k===root+'active-users')return r.fulfill(json([{userId:18,nickname:'Fixture member',postCount:2}]))
      if(k===root+'posts/28')return r.fulfill(json({...card,title:'Fixture detail 28',content:'Fixture'}))
      if(k===root+'posts/28/comments')return r.fulfill(json({items:[],total:0}))
      return r.fulfill(json(k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[]))
    })

    const initial=await open()
    await assertSidebar()
    await numbers(after?['—','—','—','—']:[0,0,0,0])
    await settle(initial,json(positive));await numbers([38,9,15,3]);assert.equal(await retry.count(),0)
    // Valid aliases and a genuine zero must be kept, even with differing today_posts.
    await settle(await open(),json({totalPosts:0,totalUsers:0,totalComments:'0',activeUsersToday:0,today_posts:29}))
    await numbers([0,0,0,0]);assert.equal(await retry.count(),0)
    const missing=await open();await settle(missing,json({totalPosts:2,activeUsers:5,today_posts:29}))
    await numbers(after?[2,5,'—','—']:[2,5,0,29])
    if(after)await retryOnly(json({totalPosts:3,activeUsers:'8',total_comments:4,active_users_today:'2'}),[3,8,4,2])
    else assert.equal(await retry.count(),0)
    const invalid=await open();await settle(invalid,json({total_posts:-1,totalUsers:' ',total_comments:false,activeUsersToday:1.5}))
    if(after){await numbers(['—','—','—','—']);await retry.waitFor()}
    else {assert.deepEqual((await values()).map(s=>s.trim()),['-1','','false','1.5'])}
    const bad=await open();await settle(bad,unavailable);await assertSidebar()
    await numbers(after?['—','—','—','—']:[0,0,0,0])
    if(after)await retryOnly(json(positive),[38,9,15,3])
    else assert.equal(await retry.count(),0)

    // Leave and return through real SPA navigation twice; late success and failure belong to older visits.
    for(const staleFails of [false,true]){
      const old=await open();await post.waitFor();await post.click();await heading('Fixture detail 28').waitFor()
      const next=await getStats(()=>page.goBack({waitUntil:'commit'}))
      await settle(next,json(positive));await numbers([38,9,15,3])
      await settle(old,staleFails?unavailable:json({totalPosts:71,totalUsers:72,totalComments:73,activeUsersToday:74}))
      await numbers(after||staleFails?[38,9,15,3]:[71,72,73,74]);assert.equal(await retry.count(),0)
      if(after)assert.equal(await page.getByText('Synthetic stats read unavailable',{exact:true}).count(),0)
    }
    assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
    console.log('PASS',mode,role,JSON.stringify({statsReads:held.length,communityReads:reads.length,errors,blocked}))
  } finally { await page.close() }
}
;(async()=>{
  const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch({executablePath:exe||await bin.executablePath(),args:bin?.args,headless:true})
  try {for(const role of Object.keys(routes))await check(browser,role)} finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
