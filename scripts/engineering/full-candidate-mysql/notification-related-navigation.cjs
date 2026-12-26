// Exercise related navigation on production-bundle notification details with isolated synthetic GETs.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [distArg, version, ...options] = process.argv.slice(2)
assert(['before', 'after'].includes(version))
const before = version === 'before', dist = path.resolve(distArg), origin = 'http://127.0.0.1:39854'
const gate = () => { let open; const wait = new Promise(r=>{open=r}); return {wait,open} }
const sleepFrame = page => page.waitForFunction(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))),null,{timeout:5000})
async function check(browser, name, role='student') {
  const page=await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce', viewport:{width:1440,height:1000}})
  page.setDefaultTimeout(9000)
  const centerChunk=gate(), pause=[gate(),gate()], gradeReads=[], detailReads=[], writes=[], errors=[], visited=[]
  const base='/'+role
  const view=id=>base+'/notifications/'+id
  const assignment=id=>base+'/assignments/'+id+'/'+(role==='teacher'?'submissions':'submit')
  const assignmentKind=name.includes('assignment'), direct=name==='known-assignment', fail=name.includes('fail')
  const make=id=>({id,title:'Notice '+id,content:'Content '+id,type:id==='201'?'grade':'system',relatedType:id==='201'?(assignmentKind?'assignment_updated':'grade'):'',data:direct?{assignmentId:'901'}:{gradeId:'701'},isRead:true,createdAt:'2026-01-02T10:00:00Z'})
  const pathIs=p=>page.waitForURL(url=>url.pathname===p)
  const read=(event,p)=>page.waitForEvent(event,q=>new URL(q.url()).pathname===p)
  const link=()=>page.getByRole('button',{name:'View Details',exact:true}).click()
  const pick=async id=>{
    await page.locator('.notification-bell button').first().click()
    await page.locator('.notification-dropdown .notification-item').filter({hasText:'Content '+id}).click()
    await pathIs(view(id)); await page.getByText('Content '+id,{exact:true}).first().waitFor()
  }
  try {
    await page.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture-only'); window.EventSource=class{addEventListener(){} close(){}}})
    page.on('framenavigated',f=>{if(f===page.mainFrame())visited.push(new URL(f.url()).pathname)})
    page.on('pageerror',e=>errors.push(e.message)); await page.routeWebSocket('**/*',ws=>ws.close())
    await page.route('**/*', async r=>{
      const u=new URL(r.request().url()), p=u.pathname
      if(r.request().method()!=='GET'){writes.push(r.request().method()+' '+p);return r.abort()}
      if(u.origin!==origin)return r.abort()
      if(!p.startsWith('/api/')){
        if(name==='back-loading' && /\/NotificationsView-[^/]+\.js$/.test(p)) await centerChunk.wait
        const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
        return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
      }
      let data={}
      if(p==='/api/users/profile')data={id:21,username:'Fixture',role:role.toUpperCase()}
      else if(p==='/api/notifications/unread/count')data={unreadCount:0}
      else if(p==='/api/notifications/my')data={items:[make('201'),make('202')],page:1,size:20,total:2,totalPages:1}
      else if(p==='/api/notifications/201'||p==='/api/notifications/202'){const id=p.split('/').pop();detailReads.push(id);data=make(id)}
      else if(p==='/api/grades/701'){
        const i=gradeReads.length;gradeReads.push(p)
        if(i>1)throw Error('unexpected grade read')
        await pause[i].wait
        if(fail)return r.fulfill({status:503,json:{code:503,message:'Fixture temporarily unavailable'}})
        data={assignmentId:i===0?'901':'902'}
      }
      else if(p.match(/^\/api\/assignments\/(901|902)$/))data={id:p.split('/').pop(),title:'Fixture assignment',status:'published',attachments:[]}
      else if(p.includes('/assignments') || p.includes('/courses') || p.includes('/submissions'))data={items:[],total:0,page:1,size:10,totalPages:0}
      return r.fulfill({json:{code:200,data}})
    })
    await page.goto(origin+view('201'),{waitUntil:'domcontentloaded'})
    await page.getByText('Content 201',{exact:true}).waitFor()
    let expected
    if(direct){await link();expected=assignment('901');await pathIs(expected)}
    else{
      await Promise.all([read('request','/api/grades/701'),link()])
      let keep=view('201')
      if(name.startsWith('bell') || name==='aba') {await pick('202');keep=view('202')}
      if(name==='aba'){await pick('201');keep=view('201')}
      if(name==='back-loading'){
        const chunk=page.waitForRequest(r=>/\/NotificationsView-[^/]+\.js$/.test(new URL(r.url()).pathname))
        await page.getByRole('button',{name:'Back to Notifications',exact:true}).click();await chunk
        assert.equal(new URL(page.url()).pathname,view('201'));keep=base+'/notifications'
      } else if(name.startsWith('back')){await page.getByRole('button',{name:'Back to Notifications',exact:true}).click();keep=base+'/notifications';await pathIs(keep)}
      if(name==='repeat'){
        await Promise.all([read('request','/api/grades/701'),link()])
      }
      const done=read('requestfinished','/api/grades/701');pause[0].open();await done
      const stale=name.startsWith('bell')||name.startsWith('back')||name==='aba'||name==='repeat'
      expected=(!before && stale)?keep:fail?(assignmentKind?base+'/notifications':base+'/assignments'):assignment('901')
      if(name==='back-loading'){
        if(before)await pathIs(expected)
        else await sleepFrame(page)
        centerChunk.open();await pathIs(expected)
      } else if(!before && stale){await sleepFrame(page);if(name!=='repeat')await page.waitForLoadState('networkidle');assert.equal(new URL(page.url()).pathname,expected)}
      else await pathIs(expected)
      if(!before && stale && !fail)assert(!visited.includes(assignment('901')))
      if(name==='repeat'){
        const next=read('requestfinished','/api/grades/701');pause[1].open();await next;expected=assignment('902');await pathIs(expected)
        if(!before)assert(!visited.includes(assignment('901')))
      }
    }
    assert.deepEqual(gradeReads,Array(direct?0:name==='repeat'?2:1).fill('/api/grades/701'))
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log('PASS',version,role,name,JSON.stringify({expected,detailReads,gradeReads,writes:writes.length,pageErrors:errors.length}))
  }finally{centerChunk.open();pause.forEach(g=>g.open());await page.close()}
}
;(async()=>{
  const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try{
    const cases=options.includes('--smoke')?[['bell-success'],['back-fail'],['back-loading']]:[['bell-success'],['back-fail'],['back-loading'],['aba'],['repeat'],['bell-assignment-fail'],['ok'],['ok','teacher'],['fail'],['assignment-fail'],['known-assignment']]
    for(const [name,role] of cases.filter(([n])=>!options.includes('--back-loading-only') || n==='back-loading'))await check(b,name,role)
  } finally {await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
