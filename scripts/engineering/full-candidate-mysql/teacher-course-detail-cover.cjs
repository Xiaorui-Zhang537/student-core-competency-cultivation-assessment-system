// node teacher-course-detail-cover.cjs FRONTEND_DIST before|after [--smoke]
// Read-only course detail; the list fixture deliberately has no cover.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), before = process.argv[3] === 'before'
assert.ok(['before','after'].includes(process.argv[3]))
const origin = 'http://127.0.0.1:39883'
const svg = {contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="12"/>'}
async function main() {
  const exe = process.env.CHROMIUM_EXECUTABLE
  const bin = !exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch(exe ? {executablePath:exe,headless:true} : {executablePath:await bin.executablePath(),args:bin.args,headless:true})
  const modes = process.argv.includes('--smoke') ? ['late-success','active-success'] : ['late-success','late-failure','active-success','active-failure','empty','external']
  try {
    for (const mode of modes) {
      const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}})
      page.setDefaultTimeout(10000)
      let release, previews=0, metas=0, navigations=0, externals=0, settled=0
      const gate = new Promise(r=>release=r), errors=[], writes=[]
      const late = mode.startsWith('late'), hasPreview = !['empty','external'].includes(mode)
      try {
        await page.addInitScript(()=>{
          localStorage.setItem('locale','zh-CN');localStorage.setItem('token','synthetic')
          window.EventSource=class{addEventListener(){}close(){}}
          const live = new Set(), create=URL.createObjectURL.bind(URL), revoke=URL.revokeObjectURL.bind(URL)
          let made=0, freed=0
          URL.createObjectURL=b=>{const url=create(b);if(b.type==='image/svg+xml'){live.add(url);made++}return url}
          URL.revokeObjectURL=u=>{if(live.delete(u))freed++;return revoke(u)}
          window.coverStats=()=>[made,freed,live.size]
        })
        page.on('pageerror',e=>errors.push(e.message))
        await page.routeWebSocket('**/*',ws=>ws.close())
        await page.route('**/*',async route=>{
          const req=route.request(), u=new URL(req.url()), p=u.pathname
          if(req.isNavigationRequest() && req.frame()===page.mainFrame())navigations++
          if(req.method()!=='GET'){writes.push(req.method()+' '+p);return route.abort()}
          if(u.origin!==origin){if(u.hostname==='fixture.invalid')externals++;return route.abort()}
          if(!p.startsWith('/api/')){
            const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
            return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
          }
          const ok=data=>route.fulfill({json:{code:200,data}})
          if(p==='/api/users/profile')return ok({id:'12',role:'TEACHER',username:'Fixture'})
          const row={id:51,title:'Course A',description:'Intro A',teacherId:12,status:'PUBLISHED'}
          if(p==='/api/courses/51'){metas++;return ok({...row,coverImage:mode==='empty'?'':mode==='external'?'https://fixture.invalid/cover.svg':'file42'})}
          if(p==='/api/courses')return ok({items:[row],page:1,size:10,total:1,totalPages:1})
          if(p==='/api/files/file42/preview'){
            previews++
            if(late)await gate
            await route.fulfill(mode.endsWith('failure')?{status:404,body:''}:svg); settled++;return
          }
          if(p==='/api/assignments')return ok({items:[],total:0,totalPages:1})
          return ok(/unread.*count/i.test(p)?0:[])
        })
        const root=page.locator('main.flex-1'), stats=()=>page.evaluate(()=>window.coverStats())
        const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
        const until=async(fn,label)=>{for(let i=0;i<200;i++){if(await fn())return;await page.waitForTimeout(25)}throw Error(mode+' '+label)}
        const leave=async()=>{
          await root.locator('nav span.cursor-pointer').click()
          await page.waitForURL(origin+'/teacher/courses')
          await root.locator('.cursor-pointer').getByRole('heading',{name:'Course A',level:3,exact:true}).waitFor()
          await frames()
        }
        await page.goto(origin+'/teacher/courses/51',{waitUntil:'domcontentloaded'})
        await root.getByText('Intro A',{exact:true}).waitFor()
        if(hasPreview)await until(()=>previews===1,'preview request')
        if(late){
          await leave();assert.deepEqual(await stats(),[0,0,0])
          const done=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/files/file42/preview')
          release();await (await done).finished();await frames()
          const stale=before && mode==='late-success'
          if(stale)await until(async()=>(await stats())[2]===1,'stale allocation')
          assert.deepEqual(await stats(),stale?[1,0,1]:[0,0,0])
        }else{
          if(hasPreview)await until(()=>settled===1,'finished preview')
          await frames()
          const img=root.locator('img.object-cover')
          const active=mode==='active-success'
          if(active)await until(()=>img.evaluateAll(es=>es.some(e=>e.naturalWidth===16)),'decoded active cover')
          else assert.equal(await img.count(),0)
          assert.deepEqual(await stats(),active?[1,0,1]:[0,0,0])
          await leave()
          assert.deepEqual(await stats(),active?[1,1,0]:[0,0,0])
        }
        assert.equal(previews,hasPreview?1:0);assert.equal(metas,1);assert.equal(navigations,1);assert.equal(externals,0)
        assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
        console.log('PASS',mode,JSON.stringify({metas,previews,stats:await stats()}))
      }finally{release();await page.close()}
    }
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
