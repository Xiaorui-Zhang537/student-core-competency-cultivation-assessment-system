// Exercise the mounted community route, not component mocks. No remote traffic or writes.
const assert = require('node:assert/strict'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg, mode] = process.argv.slice(2), after = mode === 'after'
assert(['before','after'].includes(mode))
const dist=path.resolve(distArg), origin='http://127.0.0.1:39817', root='/api/community/'
const routes={STUDENT:'/student/community', TEACHER:'/teacher/community', ADMIN:'/admin/moderation/center'}
const endpoints=['hot-topics','active-users'], json=data=>({json:{code:200,data}})
const failure={status:503,json:{message:'Synthetic sidebar read unavailable'}}
const avatar='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6OsAAAAASUVORK5CYII='
const topicData = [{id:7,name:'Rank one',postCount:12},{topic:'Rank two',postCount:3},{tag:'Rank three',count:'0'}]
const userData = [{id:33,name:'Server name',nickname:'Ranked member',avatar,post_count:'11'},
  {userId:17,username:'Fallback name',avatarUrl:null,postCount:0},
  {id:'14',name:'',nickname:'',avatar:null,post_count:0}]
const data = [topicData,userData], first=['#Rank one','Ranked member']
const post={id:28,title:'Fixture post 28',category:'学习讨论',authorId:18}
const wait=async(f,msg)=>{const until=Date.now()+10000;while(!await f()){assert(Date.now()<until,msg);await new Promise(r=>setTimeout(r,20))}}
async function check(browser,role) {
  const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1200,height:850}})
  page.setDefaultTimeout(10000)
  const en=role==='TEACHER', main=page.locator('main'), reads=[], held=[[],[]], blocked=[], errors=[]
  const heading=t=>main.getByRole('heading',{name:t,exact:true})
  const names=en?['Hot Topics','Active Users']:['热门话题','活跃用户']
  const panels=names.map(n=>heading(n).locator('..'))
  const buttons=(en?['Retry hot topics','Retry active users']:['重新加载热门话题','重新加载活跃用户']).map(n=>main.getByRole('button',{name:n,exact:true}))
  const marker=(i,label=first[i])=>panels[i].getByText(label,{exact:true})
  const list=heading(post.title), detail=heading('Fixture detail 28')
  const stats=main.getByText(en?'Members':'社区成员',{exact:true}).locator('../../..').locator('.text-3xl')
  const frames=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
  const pair=async action=>{const before=held.map(h=>h.length);await action()
    await wait(()=>held.every((h,i)=>h.length>before[i]),'missing sidebar GET');return held.map((h,i)=>h[before[i]])}
  const open=()=>pair(()=>page.goto(origin+routes[role],{waitUntil:'domcontentloaded'}))
  const settle=async(r,resp)=>{const recv=page.waitForResponse(v=>v.request()===r.request());await r.fulfill(resp);await(await recv).finished();await frames()}
  const statsReady=async()=>{await wait(async()=> (await stats.innerText())==='17','stats not independent')}
  const retry=async (i,resp)=>{
    const n=held[i].length, start=reads.length
    await buttons[i].evaluate(button=>{button.click();button.click()})
    await wait(()=>held[i].length===n+1,'missing retry');await list.waitFor();await statsReady()
    await settle(held[i][n],resp);assert.deepEqual(reads.slice(start),[root+endpoints[i]+'?limit=10'])
  }
  try{
    await page.addInitScript(locale=>{localStorage.setItem('locale',locale);localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}},en?'en-US':'zh-CN')
    page.on('pageerror',e=>errors.push(e.message));await page.routeWebSocket('**/*',r=>r.close())
    await page.route('**/*',async r=>{
      const req=r.request(),u=new URL(req.url()),k=u.pathname
      if(req.method()!=='GET'||u.origin!==origin){blocked.push([req.method(),k]);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      if(k.startsWith(root)) reads.push(k+u.search)
      const i=endpoints.findIndex(e=>k===root+e)
      if(i!==-1){assert.equal(u.search,'?limit=10');held[i].push(r);return}
      if(k==='/api/users/profile')return r.fulfill(json({id:18,username:'Fixture',role}))
      if(k===root+'stats')return r.fulfill(json({total_posts:36,active_members:17,total_comments:12,today_active_users:4}))
      if(k===root+'posts')return r.fulfill(json({items:[post],total:1}))
      if(k===root+'posts/28')return r.fulfill(json({...post,title:'Fixture detail 28',content:'Fixture'}))
      if(k===root+'posts/28/comments')return r.fulfill(json({items:[],total:0}))
      return r.fulfill(json(k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[]))
    })
    // Independent mount reads, source map/legacy aliases, rank, avatar/fallback, tag search.
    let r=await open();await statsReady()
    if(after)await list.waitFor()
    await settle(r[1],json(userData));await marker(1).waitFor();await list.waitFor()
    await settle(r[0],json(topicData));await marker(0).waitFor()
    const rankRows=panels[0].locator('div.cursor-pointer')
    assert.deepEqual(await rankRows.evaluateAll(rows=>rows.map(r=>r.innerText.split(/\s*\n\s*/))),[
      ['1','#Rank one',en?'12 posts':'12 帖子'],['2','#Rank two',en?'3 posts':'3 帖子'],['3','#Rank three',en?'0 posts':'0 帖子']])
    assert.deepEqual(await panels[1].locator('p.font-medium').allTextContents(),['Ranked member','Fallback name',''])
    assert.deepEqual(await panels[1].locator('p.text-subtle').allTextContents(),en?['11 posts','0 posts','0 posts']:['11 帖子','0 帖子','0 帖子'])
    assert.equal(await panels[1].locator('img').getAttribute('src'),avatar)
    const start=reads.length;await marker(0,'#Rank two').click()
    await wait(()=>reads.slice(start).some(k=>k.startsWith(root+'posts?') && new URL(k,origin).searchParams.get('tag')==='Rank two'),'tag search')
    assert.equal(reads.length,start+1)
    // A confirmed empty array deliberately hides each panel without offering retry.
    r=await open();await settle(r[0],json([]));await settle(r[1],json([]))
    await list.waitFor();for(const i of [0,1]){assert.equal(await heading(names[i]).count(),0);assert.equal(await buttons[i].count(),0)}
    // Separate 503s and malformed non-array successes, then a malformed row and explicit recovery.
    for(const i of [0,1]){
      r=await open();await settle(r[1-i],json(data[1-i]));await marker(1-i).waitFor();await list.waitFor()
      await settle(r[i],failure);await statsReady()
      if(after){
        await buttons[i].waitFor();assert.equal(await marker(i).count(),0)
        await retry(i,json({items:[]}));await buttons[i].waitFor()
        await retry(i,json([data[i][0],{}]));await buttons[i].waitFor();assert.equal(await marker(i).count(),0)
        await retry(i,json(data[i]));await marker(i).waitFor();assert.equal(await buttons[i].count(),0)
        assert.equal(await page.getByText('Synthetic sidebar read unavailable',{exact:true}).count(),0)
      } else {
        assert.equal(await buttons[i].count(),0);assert.equal(await heading(names[i]).count(),0)
      }
      // Also exercise malformed transport shape on initial load in both builds.
      r=await open();await settle(r[1-i],json(data[1-i]));await settle(r[i],json({items:[]}));await list.waitFor()
      if(after){await buttons[i].waitFor();await retry(i,json([]));assert.equal(await heading(names[i]).count(),0)}
      else {assert.equal(await buttons[i].count(),0);assert.equal(await heading(names[i]).count(),0)}
    }
    // Re-enter via real post detail/back; obsolete success/failure must not replace or notify the new visit.
    for(const i of [0,1])for(const staleFails of [false,true]){
      const old=await open();await settle(old[1-i],json(data[1-i]));await list.waitFor()
      await list.click();await detail.waitFor();const next=await pair(()=>page.goBack({waitUntil:'commit'}))
      await settle(next[1-i],json(data[1-i]));await settle(next[i],json(data[i]));await marker(i).waitFor()
      const oldText=i?'Old member':'#Old topic',oldData=i?[{id:44,name:oldText,post_count:9}]:[{name:'Old topic',postCount:9}]
      await settle(old[i],staleFails?failure:json(oldData))
      await marker(i,after||staleFails?first[i]:oldText).waitFor();await marker(1-i).waitFor();await list.waitFor()
      if(after){assert.equal(await buttons[i].count(),0);assert.equal(await page.getByText('Synthetic sidebar read unavailable',{exact:true}).count(),0)}
    }
    if(after)assert.deepEqual(errors,[])
    else {assert.equal(errors.length,2);assert(errors.every(e=>/map is not a function/.test(e)),JSON.stringify(errors))}
    assert.deepEqual(blocked,[])
    console.log('PASS',mode,role,JSON.stringify({sidebarReads:held.map(h=>h.length),communityReads:reads.length,expectedHistoricalErrors:errors.length,blocked}))
  } finally {await page.close()}
}
;(async()=>{const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
  const b=await chromium.launch({executablePath:exe||await bin.executablePath(),args:bin?.args,headless:true})
  try{for(const role of Object.keys(routes))await check(b,role)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
