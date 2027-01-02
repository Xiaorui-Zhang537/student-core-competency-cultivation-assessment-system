// Exercise the compiled admin course page with read-only loopback fixtures.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert(['before', 'after'].includes(mode))
const origin = 'http://127.0.0.1:39823'
const makePage = items => ({items, page:1, size:200, total:items.length, totalPages:1})
const outline = [17, 18, 19, 21, 0].map((id,i)=>({id, title:'Unit '+id, orderIndex:i, chapterId:7}))
function dataFor(revision) {
  const keys = [17, '18', '17', 19, 18, null, undefined, '', 0, '0', 71]
  const result = Array.from({length:200}, (_,i)=>({id:1001+i, fixture:'linked-assignment', lessonId:keys[(i+revision)%keys.length],
    title:'Revision '+revision+' assignment '+(1001+i)}))
  // Duplicate API rows remain visible; this index must not deduplicate them.
  result[199] = {...result[0]}
  return result
}
async function test(browser, scenario) {
  const p=await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce'})
  try {
    p.setDefaultTimeout(20000)
    await p.addInitScript(()=>{
      localStorage.setItem('token','fixture'); localStorage.setItem('locale','zh-CN')
      window.EventSource=class{ addEventListener(){} close(){} }
      window.probes={ids:0}; const parse=JSON.parse
      JSON.parse=function(...args) {
        const o=Reflect.apply(parse, JSON, args)
        if(Array.isArray(o?.data?.items) && o.data.items[0]?.fixture==='linked-assignment')
          for(const a of o.data.items) {
            const id=a.lessonId
            Object.defineProperty(a,'lessonId',{enumerable:true,configurable:true,get(){window.probes.ids++;return id}})
          }
        return o
      }
    })
    const gets=[],errors=[],writes=[],external=[]
    let revision=0
    const rows=()=>scenario==='empty-list'?[]:dataFor(revision)
    p.on('pageerror',e=>errors.push(String(e)))
    await p.routeWebSocket('**/*',ws=>ws.close())
    await p.route('**/*',async r=>{
      const q=r.request(),u=new URL(q.url()),k=u.pathname
      if(q.method()!=='GET'){writes.push(k);return r.abort()}
      if(u.origin!==origin){external.push(k);return r.abort()}
      if(!k.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()
      }
      gets.push(k+u.search)
      const ok=data=>r.fulfill({json:{code:200,data}})
      if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
      if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'}})
      if(k==='/api/chapters/course/51')return ok([{id:7,title:'Chapter'}])
      if(k==='/api/lessons/course/51')return ok(scenario==='no-lessons'?[]:outline)
      if(k==='/api/assignments'){
        assert.equal(u.searchParams.get('courseId'),'51');assert.equal(u.searchParams.get('page'),'1')
        assert.equal(u.searchParams.get('size'),'200');return ok(makePage(rows()))
      }
      if(k.endsWith('/lesson-notes')||k.includes('/students')||k.includes('/ability-reports'))return ok(makePage([]))
      return ok(k.includes('unread')?0:[])
    })
    const main=p.getByRole('main'),aside=main.locator('aside'),details=main.locator('section h4').first()
    const work=()=>p.evaluate(()=>window.probes.ids)
    async function check(id) {
      assert.equal(await details.innerText(),'Unit '+id)
      const expected=rows().filter(a=>String(a.lessonId||'')===String(id)).map(a=>a.title)
      const card=main.locator('section .panel-v2-warning').first()
      assert.equal(await card.locator('h4 + span').innerText(),String(expected.length),'associated assignment badge')
      const displayed=await card.locator('li .font-medium.truncate').allTextContents()
      assert.deepEqual(displayed,expected,'linked titles and source ordering')
    }
    await p.goto(origin+'/admin/courses/51?tab=content',{waitUntil:'domcontentloaded'})
    await aside.waitFor()
    if(scenario==='no-lessons') {
      assert.equal(await aside.getByRole('button').count(),0);assert.equal(await work(),0)
    } else {
      await check(17)
      const initial=await work(); assert.equal(initial,rows().length)
      for(const id of [18,21,0,19,17]) {
        await aside.getByRole('button',{name:new RegExp('Unit '+id+'$')}).click()
        await details.getByText('Unit '+id,{exact:true}).waitFor()
        await check(id)
      }
      const afterSwitch=await work()
      assert.equal(afterSwitch,(mode==='before'?6:1)*rows().length)
      await aside.getByRole('button',{name:/Unit 17$/}).click(); await check(17); assert.equal(await work(),afterSwitch)
      if(scenario==='full'){
        // A fresh tab mount must index the replacement response, not the previous page.
        const tab=name=>main.locator('button[aria-pressed]').filter({hasText:name})
        await tab('学生').click();await aside.waitFor({state:'detached'})
        revision=1;await tab('内容').click();await aside.waitFor();await check(17)
        assert.equal(await work()-afterSwitch,200)
      }
      console.log(mode,scenario,{initial,afterSwitch,afterRevisit:await work()})
    }
    assert.equal(gets.filter(k=>k.startsWith('/api/assignments?')).length,scenario==='full'?2:1)
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[])
    console.log(mode,scenario,'assignment requests and zero writes/errors verified')
  } finally { await p.close() }
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 try{for(const s of process.argv.includes('--smoke')?['full']:['full','empty-list','no-lessons'])await test(b,s)}
 finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
