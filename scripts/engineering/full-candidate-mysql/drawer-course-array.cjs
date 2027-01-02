// node drawer-course-array.cjs <production-dist> [--before] [--smoke]
// A single synthetic teacher and their own two courses, with intercepted HTTP only.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), before = process.argv.includes('--before')
const origin = 'http://127.0.0.1:39841'
const courses = [{id:25,title:'First course'},{id:26,title:'Second course'}]
const people = {25:[{id:41,username:'Alfa'},{id:43,username:'Charlie'}],26:[{id:42,username:'Bravo'},{id:43,username:'Charlie'}]}
const group = c => ({courseId:c.id,courseTitle:c.title,students:people[c.id]})
const recent = [{id:142,peerId:42,peerUsername:'Bravo',courseId:26,unread:0,lastContent:'Recent'}]
const paged = items => ({items,total:items.length,page:1,size:100,totalPages:1})
const gate = () => {let open;const promise=new Promise(r=>{open=r});return{open,promise}}
const entered = (g,name) => Promise.race([g.promise,new Promise((_,bad)=>setTimeout(()=>bad(Error('Did not reach '+name)),12000).unref())])
async function run(browser,mode){
  const page=await browser.newPage({viewport:{width:1440,height:1050},serviceWorkers:'block'})
  const hits=[],errors=[],held=gate(),release=gate()
  let armed=false,aggCount=0,courseGets=0
  try{
    page.setDefaultTimeout(20000)
    await page.emulateMedia({reducedMotion:'reduce'})
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(()=>{
      localStorage.setItem('token','synthetic');localStorage.setItem('locale','zh-CN')
      window.EventSource=class{static OPEN=1;readyState=1;constructor(){queueMicrotask(()=>this.onopen?.({}))}addEventListener(){}removeEventListener(){}close(){this.readyState=2}}
      window.doneRoster=0
      const open=XMLHttpRequest.prototype.open
      XMLHttpRequest.prototype.open=function(m,url,...rest){
        if(['/api/teachers/contacts','/api/teachers/my-courses','/api/teachers/students/basic'].includes(new URL(url,location.href).pathname))
          this.addEventListener('loadend',()=>window.doneRoster++,{once:true})
        return open.call(this,m,url,...rest)
      }
    })
    await page.route('**/*',async r=>{
      const url=new URL(r.request().url()),s=url.pathname
      if(url.origin!==origin)return r.abort()
      if(!s.startsWith('/api/'))return r.fulfill({path:path.join(dist,path.extname(s)?s:'index.html')}).catch(()=>r.abort())
      const ok=data=>r.fulfill({json:{code:200,data}}),busy=()=>r.fulfill({status:503,json:{message:'fixture busy'}})
      if(s==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Teacher'})
      if(s==='/api/chat/conversations/my')return ok(paged(recent))
      if(s==='/api/notifications/my'||s==='/api/chat/messages')return ok(paged([]))
      if(s==='/api/teachers/contacts'){
        if(!armed)return ok({groups:courses.map(group)})
        aggCount++
        if(mode==='aggregate'||(mode==='stale'&&aggCount===2))return ok({groups:courses.map(group)})
        return mode==='aggregate-empty'?ok({groups:[]}):busy()
      }
      if(s==='/api/teachers/my-courses'){
        if(!armed)return ok(courses)
        courseGets++
        if(mode==='stale'){held.open();await release.promise}
        if(mode==='data')return ok({data:courses})
        if(mode==='items')return ok({items:courses})
        if(mode==='empty')return ok([])
        if(mode==='failed-list')return busy()
        if(mode==='bad-list')return ok({data:{some:'invalid'}})
        if(mode==='bad-row')return ok([null,{},...courses])
        return ok(courses)
      }
      if(s==='/api/teachers/students/basic'){
        const id=Number(url.searchParams.get('courseId'))
        if(armed)hits.push(id)
        if(mode==='partial'&&id===26){held.open();await release.promise}
        if(mode==='first-error'&&id===25)return busy()
        return ok({...paged((people[id]||[]).map(p=>({studentId:p.id,studentName:p.username,username:p.username}))),courseId:id})
      }
      return ok(/unread.*count/.test(s)?0:[])
    })
    const btn=name=>page.getByRole('button',{name,exact:true}),dlg=page.getByRole('dialog')
    const row=name=>dlg.locator('.chatlist-surface').getByText(name,{exact:true}).locator('xpath=ancestor::button[1]')
    const settled=async n=>{
      await page.waitForFunction(n=>window.doneRoster>=n&&!window.__chat.loadingLists,n)
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    }
    const snap=()=>page.evaluate(()=>({groups:window.__chat.contactGroups.map(g=>g.courseName),ids:window.__chat.contacts.map(s=>s.id),loading:window.__chat.loadingLists}))
    await page.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'})
    await page.waitForFunction(()=>window.__chat.contactGroups.length===2&&!window.__chat.loadingLists)
    let fin=await page.evaluate(()=>window.doneRoster)
    if(mode==='scoped'){await btn('聊天').click();await settled(++fin);armed=true;await row('Bravo').click()}
    else{armed=true;await btn('聊天').click()}
    if(mode==='stale'){
      await entered(held,'unfiltered course list');await row('Bravo').click()
      await page.waitForFunction(()=>window.__chat.contactGroups.map(g=>g.courseId).join()==='26'&&!window.__chat.loadingLists)
      release.open()
    }
    if(mode==='partial'&&!before){
      await entered(held,'second course roster');assert.deepEqual(await snap(),{groups:[],ids:['41','43'],loading:true});release.open()
    }
    const wrapper=['data','items'].includes(mode),canonical=['canonical','aggregate-empty','partial','first-error','bad-row'].includes(mode)
    const expected=mode==='scoped'?[26]:wrapper||(!before&&canonical)?[25,26]:[]
    const all=mode==='aggregate'||wrapper||(!before&&canonical&&mode!=='first-error')
    const groups=all?['First course','Second course']:mode==='scoped'?['Course 26']:mode==='stale'||(!before&&mode==='first-error')?['Second course']:[]
    const ids=all?['41','43','42','43']:groups.length?['42','43']:[]
    const aggs=mode==='stale'?2:1, list=mode==='aggregate'||mode==='scoped'?0:1
    await settled(fin+aggs+list+expected.length)
    assert.deepEqual(hits,expected);assert.equal(aggCount,aggs);assert.equal(courseGets,list)
    assert.deepEqual(await snap(),{groups,ids,loading:false});await btn('联系人').click()
    const txt=await dlg.locator('.chatlist-surface').innerText()
    for(const title of groups)assert.ok(txt.includes(title),txt)
    if(!groups.length)assert.ok(!txt.includes('First course')&&!txt.includes('Second course'),txt)
    assert.deepEqual(errors,[]);console.log(mode,JSON.stringify({aggCount,courseGets,basic:hits,groups,ids}))
  }finally{release.open();await page.close()}
}
;(async()=>{
  const e=process.env.CHROMIUM_EXECUTABLE
  const bin=!e&&(await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(e?{executablePath:e,headless:true,args:['--no-sandbox']}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  const modes=process.argv.includes('--smoke')
    ? ['canonical','items','partial','scoped','stale']
    : ['canonical','aggregate-empty','items','data','partial','scoped','stale','first-error','empty','bad-list','bad-row','failed-list','aggregate']
  try{for(const mode of modes)await run(browser,mode)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
