// Compiled Vue routes, synthetic reads only. Uses native hit testing/clicks, never submits a form.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [distArg,mode]=process.argv.slice(2),after=mode==='after',dist=path.resolve(distArg),origin='http://127.0.0.1:39232'
assert(['before','after'].includes(mode));const sizes=[[1440,900],[1280,800],[1920,1080],[390,844]]
async function sample(buttons){
  return buttons.evaluateAll(bs=>bs.map(e=>{
    const rect=e.getBoundingClientRect(),hits=[]
    for(const yf of [.25,.5,.75]) for(const xf of [.2,.5,.8]){
      const target=document.elementFromPoint(rect.left+rect.width*xf,rect.top+rect.height*yf)
      hits.push(e.contains(target)?'button':target?.closest('.dock-container,.dock-items,.dock-item,.dock')?'dock':'other')
    }
    return {name:e.innerText,center:hits[4],reachable:hits.filter(x=>x==='button').length,hits}
  }))
}
async function check(b,theme,view,priorHidden){
  const p=await b.newPage({viewport:{width:1440,height:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
  const writes=[],errors=[],reads=[];p.setDefaultTimeout(10000)
  try{
    await p.addInitScript(theme=>{
      Object.entries({locale:'en-US',darkMode:String(theme==='dark'),themeName:theme,token:'fixture',backgroundLight:'none',backgroundDark:'none'}).forEach(([k,v])=>localStorage.setItem(k,v))
      window.EventSource=class {addEventListener(){}close(){}}
    },theme)
    p.on('pageerror',e=>errors.push(e.message)); await p.routeWebSocket('**/*',ws=>ws.close())
    await p.route('**/*',r=>{
      const q=r.request(),u=new URL(q.url()),k=u.pathname
      if(q.method()!=='GET'){writes.push(q.method()+' '+k);return r.abort()}
      if(u.origin!==origin) return r.abort()
      if(!k.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(k)?'.'+decodeURIComponent(k):'index.html')
        return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()
      }
      reads.push(k)
      const data=k==='/api/users/profile'?{id:12,role:'TEACHER',username:'Fixture Teacher'}:
        k==='/api/courses'?{items:[{title:'Fixture course',id:1,teacherId:12,status:'published'}],total:1,size:10,page:1,totalPages:1}:
        k.includes('assignments')?{items:[],total:0,page:1,size:10,totalPages:0}:/unread.*count/i.test(k)?0:[]
      return r.fulfill({json:{code:200,data}})
    })
    const button=name=>p.getByRole('button',{name,exact:true})
    const dock=p.locator('body .dock-items').filter({has:p.locator('button.dock-item')})
    const pref=hidden=>button(hidden?'Show Dock':'Hide Dock')
    const visible=async(on)=>{await dock.waitFor({state:on?'visible':'hidden'});if(on)assert.equal(await dock.count(),1)}
    const footer=p.locator('.modal-footer-glass'),controls=footer.getByRole('button'),cancel=footer.getByRole('button',{name:'Cancel',exact:true})
    const course=view==='courses',create=button(course?'Create Course':'Create Assignment').first()
    const open=async(opener=create)=>{
      await opener.click();await footer.waitFor();assert.equal(await controls.count(),2)
      await p.waitForFunction(()=>[...document.querySelectorAll('.modal-footer-glass button')].every(e=>!e.disabled))
      await visible(!(priorHidden||(after&&course)));await pref(priorHidden).waitFor()
    }
    const closed=async()=>{await footer.waitFor({state:'hidden'});await visible(!priorHidden);await pref(priorHidden).waitFor()}
    await p.goto(origin+'/teacher/'+view,{waitUntil:'domcontentloaded'})
    await visible(true);if(priorHidden){await pref(false).click();await visible(false)}
    const dockGeometry=()=>dock.evaluate(e=>{const bound=e.closest('.dock-container').getBoundingClientRect();return {width:bound.width, itemCenters:[...e.querySelectorAll('button.dock-item')].map(b=>{const r=b.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2,b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))]})}})
    if(course&&!priorHidden){
      await p.waitForTimeout(250);const initial=await dockGeometry()
      await open();await p.setViewportSize({width:1450,height:900});await p.waitForTimeout(150)
      await p.setViewportSize({width:1440,height:900});await p.waitForTimeout(150);await cancel.press('Enter');await closed()
      const restored=await dockGeometry()
      assert(Math.abs(initial.width-restored.width)<1,'dock width after close: '+JSON.stringify({initial,restored}))
      assert.deepEqual(restored.itemCenters,initial.itemCenters)
      assert(restored.itemCenters.every(c=>c[2]),'dock button centers must be reachable')
      console.log('PASS',theme,'restored dock width',restored.width,'and interactive centers',restored.itemCenters.length)
    }
    await open();assert.equal(await p.locator('html').getAttribute('data-theme'),theme)
    const grid={}
    for(const [width,height] of sizes){
      await p.setViewportSize({width,height});await p.evaluate(()=>window.scrollTo(0,0))
      await p.waitForTimeout(250);await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      const cells=await sample(controls);grid[width+'x'+height]=cells.map(c=>[c.reachable,c.center])
      if(after||!course||priorHidden)assert(cells.every(c=>c.reachable===9),JSON.stringify({theme,view,priorHidden,width,cells}))
      else{
        assert(cells.every(c=>c.hits.includes('dock')&&!c.hits.includes('other')),JSON.stringify(cells))
        if(width===1440||width===1280)assert(cells.every(c=>c.center==='dock'))
        if(width===1440)await assert.rejects(()=>cancel.click({trial:true,timeout:850}),/Timeout/)
      }
    }
    await p.setViewportSize({width:1440,height:900});await p.waitForTimeout(250)
    if(course&&(priorHidden||after)){
      const selects=p.locator('#courseForm button.ui-pill--select')
      await selects.nth(0).click();await p.locator('.ui-popover-menu').getByRole('button',{name:'Engineering',exact:true}).click();assert.match(await selects.nth(0).innerText(),/Engineering/)
      await selects.nth(1).click();const cal=p.locator('.popover-glass').filter({has:p.locator('.day-btn')});await cal.locator('.day-btn').nth(12).click();await cal.waitFor({state:'hidden'})
      await controls.nth(1).click({trial:true}) // actual actionability without submitting
    }
    if(!after&&course&&!priorHidden){
      await cancel.press('Enter')
    }else await cancel.click()
    await closed()
    if(course){
      await open(button('Edit'));assert.match(await p.locator('.modal-header h3').innerText(),/edit/i)
      assert.equal(await p.locator('#courseForm input[type=text]').first().inputValue(),'Fixture course')
      await p.locator('.modal-header button').click();await closed()
      await open();await p.mouse.click(6,420);await closed()
      await open();await cancel.press('Enter');await closed()
      if(priorHidden){await pref(true).click();await visible(true);await pref(false).waitFor()}
      // Navigate via the real layout, then back/forward out of an open course modal.
      await button('Me').click();await p.locator('a[href="/teacher/help"]').click()
      const help=p.getByRole('heading',{name:'Find answers first then use the right path'});await help.waitFor()
      await p.goBack();await create.waitFor();await visible(true);await create.click();await footer.waitFor();await visible(!after)
      await p.goForward();await help.waitFor();await visible(true);assert.equal(await footer.count(),0)
      await p.goBack();await create.waitFor();await visible(true);assert.equal(await footer.count(),0)
    }
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);console.log('PASS',JSON.stringify({mode,theme,view,priorHidden,grid,reads:reads.length,writes,errors}))
  }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
try{for(const t of ['light','dark']){await check(b,t,'courses',false);await check(b,t,'courses',true);await check(b,t,'assignments',false)}}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
