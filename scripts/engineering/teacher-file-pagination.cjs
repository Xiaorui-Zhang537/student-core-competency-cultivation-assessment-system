// node teacher-file-pagination.cjs FRONTEND_DIST before|after
// All course/file data are synthetic. No HTTP server, real account or remote writes.
const assert = require('node:assert/strict'), path = require('node:path')
const { chromium } = require('playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert.ok(['before', 'after'].includes(mode))
const old = mode === 'before', origin = 'http://127.0.0.1:39611'
const files = kind => Array.from({length:35},(_,i)=>({
  id:(kind==='material'?500:700)+i, originalName:name(kind,i+1), fileSize:2048
}))
const name = (kind,n) => kind+'-'+String(n).padStart(2,'0')+(kind==='material'?'.pdf':'.mp4')
async function main(){
  const bin = (await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true})
  const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1050}})
  page.setDefaultTimeout(25000);page.setDefaultNavigationTimeout(65000)
  let reads=[], errors=[], all=[], groups=0
  const fixtures=['detail','material','video','lessons','lesson-files','assignments','chapters']
  const card=k=>page.locator(k==='material'?'.order-2.h-full':'.order-1.h-full').filter({has:page.locator('.pg-current')})
  const modal=()=>page.locator('.modal-shell').filter({has:page.locator('.pg-current')})
  const next=box=>box.locator('button.pg-btn').nth(2).click()
  const last=box=>box.locator('button.pg-btn').nth(3).click()
  const size=async(box,n)=>{await box.locator('button.ui-pill--select').click();await page.locator('.ui-popover-menu:visible').getByRole('button',{name:String(n),exact:true}).click()}
  const check=async(box,k,p,n,lo,hi,numbers)=>{
    assert.equal((await box.locator('.pg-current').innerText()).trim(),String(p))
    assert.equal((await box.locator('button.ui-pill--select').innerText()).trim(),String(n))
    const idx=numbers || Array.from({length:Math.max(0,hi-lo+1)},(_,i)=>lo+i)
    assert.deepEqual(await box.locator('ul.divide-y li .text-sm.truncate').allInnerTexts(),idx.map(i=>name(k,i)))
  }
  const marker=t=>{assert.deepEqual(errors,[]);assert.deepEqual(reads,fixtures);groups++;console.log('PASS '+t)}
  // The app shell polls the notification count on its own timer; it is not a resource-list read.
  const nonPoll=()=>all.filter(p=>p!=='/api/notifications/unread/count').length
  let settled=0
  const start=async()=>{
    reads=[];all=[]
    await page.goto(origin+'/teacher/courses/51',{waitUntil:'domcontentloaded'})
    await card('material').getByText(name('material',1),{exact:true}).waitFor()
    await page.waitForFunction(()=>document.body.innerText.includes('Fixture lesson'))
    await page.waitForTimeout(150)
    assert.deepEqual(reads,fixtures);settled=nonPoll()
  }
  const noMore=()=>{assert.equal(nonPoll(),settled);assert.deepEqual(reads,fixtures)}
  page.on('pageerror',err=>errors.push(String(err)))
  try {
    await page.addInitScript(host=>{if(location.origin===host){localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.EventSource=class {addEventListener(){}close(){}}}},origin)
    await page.routeWebSocket('**/*',ws=>ws.close())
    await page.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),p=u.pathname
      if(u.origin!==origin)return route.abort()
      if(req.method()!=='GET'){errors.push(req.method()+' '+p);return route.abort()}
      if(!p.startsWith('/api/')){
        const file=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
        return file.startsWith(dist+path.sep)?route.fulfill({path:file}).catch(()=>route.abort()):route.abort()
      }
      all.push(p+u.search)
      const ok=data=>route.fulfill({json:{code:200,message:'Success',data}})
      const read=(key,data)=>{reads.push(key);return ok(data)}
      if(p==='/api/users/profile')return ok({id:'12',username:'Fixture Teacher',role:'TEACHER'})
      if(p==='/api/courses/51')return read('detail',{id:51,title:'Fixture Course',description:'Synthetic',teacherId:12,status:'PUBLISHED'})
      if(p==='/api/files/related'&&u.searchParams.get('relatedId')==='51'){
        for(const k of ['material','video'])if(u.searchParams.get('purpose')==='course_'+k)return read(k,files(k))
      }
      if(p==='/api/lessons/course/51')return read('lessons',[{id:501,title:'Fixture lesson',chapterId:551,courseId:51,weight:1}])
      if(p==='/api/lessons/501/materials')return read('lesson-files',[])
      if(p==='/api/assignments'&&u.searchParams.get('courseId')==='51')return read('assignments',{items:[],total:0,page:1,size:100,totalPages:1})
      if(p==='/api/chapters/course/51')return read('chapters',[{id:551,title:'Chapter One',courseId:51,orderIndex:1}])
      if(/^\/api\/(assignments|courses|files|chapters|lessons|grades|submissions)(\/|$)/.test(p))errors.push('Unexpected '+p)
      return ok(/unread.*count/i.test(p)?0:[])
    })
    for(const changed of ['material','video']){
      const other=changed==='material'?'video':'material',a=card(changed),b=card(other)
      await start()
      await check(a,changed,1,10,1,10);await check(b,other,1,10,1,10)
      await next(a);await next(b);await next(b)
      await check(a,changed,2,10,11,20);await check(b,other,3,10,21,30)
      marker(changed+' independent navigation and default sizes')
      await size(a,50)
      await check(a,changed,1,50,1,35)
      if(old)await check(b,other,1,50,1,35)
      else await check(b,other,3,10,21,30)
      noMore();marker(changed+' → 50, '+other+' '+(old?'reset to page 1, rows 1–35':'kept page 3, rows 21–30'))
      await size(a,20)
      await last(a);await check(a,changed,2,20,21,35)
      await a.locator('input[placeholder]').fill(changed+'-35')
      await check(a,changed,1,20,35,35)
      await a.locator('input[placeholder]').fill('')
      await check(a,changed,1,20,1,20)
      if(old)await check(b,other,1,20,1,20)
      else await check(b,other,3,10,21,30)
      noMore();marker(changed+' search resets own page; clear keeps own size')
    }
    for (const changed of ['material','video']){
      const other=changed==='material'?'video':'material',a=card(changed),b=card(other)
      await start()
      await b.locator('input[placeholder]').fill(other+'-2')
      const matches=Array.from({length:10},(_,i)=>20+i)
      await check(b,other,1,10,0,0,matches)
      await size(a,20)
      assert.equal(await b.locator('input[placeholder]').inputValue(),other+'-2')
      await check(b,other,1,old?20:10,0,0,matches)
      const row=b.locator('li').filter({hasText:name(other,24)})
      assert.equal(await row.getByRole('button',{name:'下载',exact:true}).count(),1)
      assert.equal(await row.getByRole('button',{name:'删除',exact:true}).count(),1)
      noMore();marker(changed+' size change preserves other query, matching order and row actions')
    }
    await start()
    await next(card('material'));await next(card('video'))
    await page.getByRole('button',{name:'选视频',exact:true}).click()
    const box=modal()
    await check(box,'video',2,10,11,20)
    await size(box,20);await next(box)
    await check(box,'video',2,20,21,35)
    await box.getByRole('button',{name:'关闭',exact:true}).last().click()
    await box.waitFor({state:'hidden'})
    await check(card('video'),'video',2,20,21,35)
    if(old)await check(card('material'),'material',2,20,21,35)
    else await check(card('material'),'material',2,10,11,20)
    noMore();marker('video modal and video card share page/size; materials '+(old?'also altered':'unaffected'))
    console.log('PASS',groups,'groups per build; 7 scoped GETs per mount, no extra resource GETs, no non-GETs or page errors')
  }catch(e){console.error({reads, all,errors,body:(await page.locator('body').innerText()).slice(-1700)});throw e}
  finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
