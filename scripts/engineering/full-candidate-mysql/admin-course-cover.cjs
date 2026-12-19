// node admin-course-cover.cjs FRONTEND_DIST before|after [--smoke|--retry-only]
// Synthetic read-only admin course detail, including delayed metadata/preview across real SPA navigation.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), before = process.argv[3] === 'before'
assert.ok(['before','after'].includes(process.argv[3]))
const origin = 'http://127.0.0.1:39891', external = 'https://fixture.invalid/cover.svg'
const svg = {contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="12"/>'}
function gate() {
  let release
  return {wait:new Promise(r=>release=r), release:()=>release()}
}
async function main(){
  const exe=process.env.CHROMIUM_EXECUTABLE
  const bin=!exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  try {
    const modes=['metadata-exit','preview-exit','preview-error-exit','protected','direct','empty','fallback','broken','metadata-reload']
    const recovery=['retry-once','retry-twice','retry-export']
    const selected=process.argv.includes('--retry-only') ? recovery : process.argv.includes('--smoke') ? [...modes.slice(0,2),'retry-twice'] : [...modes,...recovery]
    for (const mode of selected){
      const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}})
      const gateMeta=gate(), gateBlob=gate(), errors=[], writes=[]
      let meta=0, xhr=0, image=0, direct=0, docs=0, exports=0
      page.setDefaultTimeout(12000)
      const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      const root=page.locator('main.flex-1')
      const until=async(fn,label)=>{for(let i=0;i<240;i++){if(await fn())return;await page.waitForTimeout(25)}throw Error(label+' '+JSON.stringify({mode,meta,xhr,image,direct,errors}))}
      try{
        await page.addInitScript(()=>{
          localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture')
          window.EventSource=class{addEventListener(){}close(){}}
          const create=URL.createObjectURL.bind(URL), revoke=URL.revokeObjectURL.bind(URL), live=new Set()
          let made=0,freed=0
          URL.createObjectURL=b=>{const u=create(b);if(b instanceof Blob && b.type==='image/svg+xml'){made++;live.add(u)}return u}
          URL.revokeObjectURL=u=>{if(live.delete(u))freed++;return revoke(u)}
          window.coverStats=()=>[made,freed,live.size]
        })
        page.on('pageerror',e=>errors.push(e.message))
        await page.routeWebSocket('**/*', ws=>ws.close())
        await page.route('**/*',async route=>{
          const req=route.request(),u=new URL(req.url()),p=u.pathname
          if(req.isNavigationRequest() && req.frame()===page.mainFrame())docs++
          if(req.method()!=='GET'){writes.push([req.method(),p]);return route.abort()}
          if(req.url()===external){direct++;return route.fulfill(svg)}
          if(u.origin!==origin)return route.abort()
          if(!p.startsWith('/api/')){
            const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
            return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
          }
          const ok=data=>route.fulfill({json:{code:200,data}})
          if(p==='/api/admin/exports/course-data.zip'){
            assert.equal(u.searchParams.get('courseId'),'51')
            exports++;return route.fulfill({status:503,body:'fixture export unavailable'})
          }
          if(p==='/api/users/profile')return ok({id:'12',role:'ADMIN',username:'Fixture'})
          if(p==='/api/admin/courses/51'){
            meta++
            if(mode==='metadata-exit')await gateMeta.wait
            if(mode==='retry-twice' && meta===2)await gateMeta.wait
            if((['metadata-reload','retry-once'].includes(mode) && meta===1) || (mode==='retry-twice' && meta<=2))return route.fulfill({status:503,json:{message:'synthetic unavailable'}})
            return ok({course:{id:51,title:'Fixture course',coverImage:mode==='direct'?external:mode==='empty'?'':'file42'},activeEnrollments:0})
          }
          if(p==='/api/files/file42/preview'){
            if(req.resourceType()==='image'){image++;return route.fulfill(mode==='broken'?{status:404,body:''}:svg)}
            xhr++
            if(['preview-exit','preview-error-exit'].includes(mode))await gateBlob.wait
            return route.fulfill(['fallback','broken','preview-error-exit'].includes(mode)?{status:404,body:''}:svg)
          }
          return ok(/unread.*count/i.test(p)?0:/admin\/courses|reports/.test(p)?{items:[],total:0,totalPages:1}:[])
        })
        await page.goto(origin+'/admin/courses/51',{waitUntil:'domcontentloaded'})
        const leave=async()=>{await root.getByRole('button',{name:'返回',exact:true}).click();await page.waitForURL(u=>u.pathname==='/admin/courses');await root.locator('[data-export-root="1"]').waitFor({state:'detached'});await frames()}
        const stats=()=>page.evaluate(()=>window.coverStats())
        if(recovery.includes(mode)){
          const alert=root.getByRole('alert')
          const retry=alert.getByRole('button',{name:'重试',exact:true})
          if(mode==='retry-export'){
            await root.locator('img[alt="Fixture course"]').waitFor()
            await root.getByRole('button',{name:'导出课程ZIP',exact:true}).click()
          }
          await alert.waitFor()
          assert.equal(meta,1)
          assert.equal(exports,mode==='retry-export'?1:0)
          if(before){assert.equal(await retry.count(),0)}
          else {
            await retry.click()
            if(mode==='retry-twice'){
              await until(()=>meta===2,'second detail read pending')
              await alert.waitFor({state:'detached'});assert.equal(await retry.count(),0)
              gateMeta.release();await retry.waitFor();await retry.click()
            }
            await until(()=>root.locator('img[alt="Fixture course"]').evaluateAll(es=>es.some(e=>e.naturalWidth===16)),'recovered without document navigation')
            assert.equal(meta,mode==='retry-twice'?3:2)
            assert.equal(await alert.count(),0)
            assert.equal(xhr,mode==='retry-export'?2:1)
            assert.equal(exports,mode==='retry-export'?1:0)
          }
          assert.equal(docs,1);assert.equal(new URL(page.url()).pathname,'/admin/courses/51')
          console.log('recovery',mode,{docs,exports})
        }else if(mode.endsWith('-exit')){
          const metadata=mode==='metadata-exit', activeGate=metadata?gateMeta:gateBlob
          await until(()=>metadata?meta===1:xhr===1,'pending response')
          await leave()
          const response=page.waitForResponse(r=>new URL(r.url()).pathname===(metadata?'/api/admin/courses/51':'/api/files/file42/preview'))
          activeGate.release();await (await response).finished();await frames()
          if(before && mode!=='preview-error-exit')await until(async()=>(await stats())[2]===1,'stale URL allocated')
          assert.deepEqual(await stats(),before && mode!=='preview-error-exit'?[1,0,1]:[0,0,0])
          assert.equal(xhr,metadata&&!before?0:1);assert.equal(image,0)
        }else{
          if(mode==='metadata-reload'){await root.locator('[role=alert]').waitFor();await page.reload({waitUntil:'domcontentloaded'})}
          await root.getByText('Fixture course',{exact:true}).first().waitFor()
          const img=root.locator('img[alt="Fixture course"]')
          if(['empty','broken'].includes(mode)){
            if(mode==='broken')await until(()=>image===1,'fallback image fetch')
            await root.getByText('无封面',{exact:true}).waitFor()
            assert.equal(await img.count(),0)
          }else {await until(()=>img.evaluateAll(es=>es.some(e=>e.naturalWidth===16)),'decoded cover')}
          assert.equal(meta,mode==='metadata-reload'?2:1)
          assert.equal(xhr,['empty','direct'].includes(mode)?0:1)
          assert.equal(image,['broken','fallback'].includes(mode)?1:0)
          assert.equal(direct,mode==='direct'?1:0)
          const blob=['protected','metadata-reload'].includes(mode)
          assert.deepEqual(await stats(),blob?[1,0,1]:[0,0,0])
          await leave()
          assert.deepEqual(await stats(),blob?[1,1,0]:[0,0,0])
        }
        assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
        console.log('PASS',mode,JSON.stringify({meta,xhr,image,direct,stats:await stats()}))
      } finally {gateMeta.release();gateBlob.release();await page.close()}
    }
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
