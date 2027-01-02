// node drawer-same-course.cjs <production-dist> [--before]
// Same synthetic teacher, same course, two ordinary clicks. No external requests.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const origin = 'http://127.0.0.1:39841', dist = path.resolve(process.argv[2])
const before = process.argv.includes('--before')
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')
const members = tag => ['Alfa','Bravo','Charlie'].map((username,i)=>({id:41+i,username,avatar:origin+'/avatar-'+(41+i)+'-'+tag+'.png'}))
const groups = tag => [
  {courseId:25,courseTitle:'Course 25 '+tag,students:members(tag)},
  {courseId:26,courseTitle:'Other own course',students:[members(tag)[2]]}
]
const recent=members('initial').slice(0,2).map(p=>({id:100+p.id,peerId:p.id,peerUsername:p.username,courseId:25,lastContent:'Recent',unread:0}))
const paged=items=>({items,total:items.length,page:1,size:100,totalPages:1})
const gate=()=>{let open; const promise=new Promise(r=>open=r);return{open,promise}}
async function until(g,label){await Promise.race([g.promise,new Promise((_,bad)=>{setTimeout(()=>bad(Error(label)),10000).unref()})])}
async function run(browser,mode){
  const p=await browser.newPage({viewport:{width:1440,height:1050},serviceWorkers:'block'})
  p.setDefaultTimeout(25000)
  const errors=[],hits=[],a=gate(),b=gate(),releaseA=gate(),releaseB=gate()
  let armed=false,agg=0,fin=0
  try{
    p.on('pageerror',e=>errors.push(e.message))
    await p.addInitScript(()=>{
      // Keep unrelated chat SSE quiet; no artificial reconnects between pointer events.
      window.EventSource = class {
        static OPEN=1; readyState=1
        constructor(){queueMicrotask(()=>this.onopen?.({}))}
        addEventListener(){} removeEventListener(){} close(){this.readyState=2}
      }
      localStorage.setItem('token','synthetic');localStorage.setItem('locale','zh-CN')
      const open=XMLHttpRequest.prototype.open
      window.finishedRoster=0
      XMLHttpRequest.prototype.open=function(m,url,...rest){
        if(['/api/teachers/contacts','/api/teachers/students/basic'].includes(new URL(url,location.href).pathname))
          this.addEventListener('loadend',()=>window.finishedRoster++,{once:true})
        return open.call(this,m,url,...rest)
      }
    })
    await p.route('**/*',async r=>{
      const u=new URL(r.request().url()),s=u.pathname
      if(u.origin!==origin)return r.abort()
      if(s.startsWith('/avatar-'))return r.fulfill({contentType:'image/png',body:pixel})
      if(!s.startsWith('/api/'))return r.fulfill({path:path.join(dist,path.extname(s)?s:'index.html')}).catch(()=>r.abort())
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(s==='/api/users/profile')return ok({id:12,role:'TEACHER',username:'Teacher'})
      if(s==='/api/chat/conversations/my')return ok(paged(recent))
      if(s==='/api/notifications/my')return ok(paged([]))
      if(s==='/api/chat/messages')return ok(paged([]))
      if(s==='/api/teachers/contacts'){
        if(!armed)return ok({groups:groups('initial')})
        const n=++agg;hits.push('agg'+n)
        if(n===1){a.open();await releaseA.promise}
        if(n===2){b.open();await releaseB.promise}
        if((mode==='fallback'&&n===1)||(mode==='recover'&&n===2)||(mode==='empty-last'&&n===1))return ok({groups:[]})
        return ok({groups:groups(n===1?'A':'B')})
      }
      if(s==='/api/teachers/students/basic'){
        hits.push('basic');assert.equal(u.searchParams.get('courseId'),'25')
        if(mode==='recover')return r.fulfill({status:503,json:{message:'synthetic busy'}})
        return ok(paged(mode==='empty-last'?[]:members('A')))
      }
      return ok(/unread.*count/.test(s)?0:[])
    })
    await p.emulateMedia({reducedMotion:'reduce'})
    const btn=name=>p.getByRole('button',{name,exact:true}),dlg=p.getByRole('dialog')
    const row=name=>dlg.locator('.chatlist-surface').getByText(name,{exact:true}).locator('xpath=ancestor::button[1]')
    const complete=async(count=1)=>{
      fin+=count;await p.waitForFunction(n=>window.finishedRoster>=n,fin)
      // The two-frame paint barrier also uses the page's existing 25s timeout.
      await p.waitForFunction(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    }
    const snap=()=>p.evaluate(()=>({groups:window.__chat.contactGroups.map(g=>g.courseName),ids:window.__chat.contacts.map(s=>s.id),avatars:window.__chat.contacts.map(s=>s.avatar)}))
    await p.goto(origin+'/teacher/courses',{waitUntil:'domcontentloaded'})
    await p.waitForFunction(()=>window.__chat.contactGroups.length===2&&!window.__chat.loadingLists)
    fin=await p.evaluate(()=>window.finishedRoster)
    await btn('聊天').click();await complete()
    assert.deepEqual((await snap()).ids,['41','42','43','43']) // valid membership in both own courses
    armed=true
    await row('Alfa').click();await until(a,'Missing first roster')
    await row('Bravo').click();await until(b,'Missing second roster')
    const firstIsA=mode==='A-first', last=firstIsA?'B':'A', early=firstIsA?'A':'B'
    ;(firstIsA?releaseA:releaseB).open();await complete(mode==='recover'?2:1)
    if(mode==='recover')assert.deepEqual((await snap()).groups,[])
    ;(firstIsA?releaseB:releaseA).open();await complete(mode==='fallback'||mode==='empty-last'?2:1)
    const state=await snap();assert.equal(agg,2)
    if(mode==='empty-last'){
      assert.deepEqual(state.groups,[]);assert.deepEqual(state.ids,['41','42','43']);console.log(mode,'unchanged empty groups; completed fallback roster retained')
    }else{
      assert.deepEqual(state.groups,[mode==='fallback'?'Course 25':'Course 25 '+last])
      const mixed=before&&mode!=='recover', want=members(last).map(s=>s.avatar)
      assert.deepEqual(state.avatars,mixed?[...members(early).map(s=>s.avatar),...want]:want)
      await btn('联系人').click()
      const img=await row('Charlie').locator('img').getAttribute('src');assert.equal(img,want[2])
      armed=false;await row('Charlie').click()
      const hdr=dlg.locator('div.border-b').filter({has: p.getByText('Charlie',{exact:true})}).locator('img').last()
      const expected=mixed?members(early)[2].avatar:want[2]
      await p.waitForFunction(v=>String(window.__chat.peerId)==='43'&&window.__chat.peerAvatar===v,expected)
      assert.equal(await hdr.getAttribute('src'),expected)
      console.log(mode,'row='+img,'header='+expected,'members='+state.ids.join(','))
    }
    assert.deepEqual(errors,[]);assert.equal(hits.filter(v=>v==='basic').length,['fallback','recover','empty-last'].includes(mode)?1:0)
  }finally{releaseA.open();releaseB.open();await p.close()}
}
;(async()=>{
  const e=process.env.CHROMIUM_EXECUTABLE
  const bin=!e&&(await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(e?{executablePath:e,headless:true,args:['--no-sandbox']}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  try{for(const mode of ['B-first','A-first','fallback','recover','empty-last'])await run(browser,mode)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
