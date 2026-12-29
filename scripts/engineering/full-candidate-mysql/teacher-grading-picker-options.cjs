// Real production Vue route, synthetic GET responses only. Never grade, upload or call a provider.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3], after = mode === 'after'
assert.ok(after || mode === 'before', 'usage: node script.cjs dist before|after [--smoke]')
const origin = 'http://127.0.0.1:39759'
const delay = ms => new Promise(r=>setTimeout(r,ms))
const until = async (f, why) => {
  for (const end = Date.now() + 15000; Date.now() < end;) { if (await f()) return; await delay(25) }
  throw Error('timeout: ' + why)
}
const pack = items => ({items,total:items.length,page:1,size:200})
const assignment = (id,version,scoped) => (scoped?'':'Fixture course · ')+'Assignment '+id+' v'+version
async function main() {
  const exe = process.env.CHROMIUM_EXECUTABLE
  const bin = !exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch(exe ? {executablePath:exe,headless:true} : {executablePath:await bin.executablePath(),args:bin.args,headless:true})
  const suite = process.argv.includes('--smoke')
    ? ['course-deep','course-error','course-early-choice','all-stale-response','all-old-first']
    : ['course-deep','course-options','course-closed','course-empty','course-error','course-error-reopen',
       'all-deep','all-empty','all-error-reopen','course-early-choice','all-early-choice','course-manual-recovery','all-stale-response','all-same-assignment','all-old-first']
  const single = process.argv.find(v=>v.startsWith('--case='))?.slice(7)
  assert.ok(!single || suite.includes(single), 'unknown case: '+single)
  const cases=single?[single]:suite
  try { for (const c of cases) {
    const scoped=c.startsWith('course-'), deep=c.endsWith('-deep'), stale=c==='all-stale-response'||c==='all-same-assignment'
    const oldFirst=c==='all-old-first', recovered=c==='course-manual-recovery', early=c.endsWith('-early-choice')||recovered, empty=c.endsWith('-empty'), err=c.includes('error')
    const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1080}})
    page.setDefaultTimeout(20000)
    const options=[], subs=[], related=[], errors=[], writes=[], foreign=[], unexpected=[], params=[]
    let release, releaseNew, optionsDone=0, reopened=false
    const held=new Promise(r=>{release=r}), newHeld=new Promise(r=>{releaseNew=r})
    let metadataStarted=0, metadataDone=0
    try {
      await page.addInitScript(()=>{localStorage.setItem('token','fixture-only');localStorage.setItem('locale','zh-CN');window.EventSource=class {addEventListener(){}close(){}}})
      page.on('pageerror',e=>errors.push(e.message))
      await page.routeWebSocket('**/*',ws=>ws.close())
      await page.route('**/*',async route=>{
        const req=route.request(),u=new URL(req.url()),p=u.pathname
        if(req.method()!=='GET'){writes.push(req.method()+' '+p);return route.abort()}
        if(u.origin!==origin){foreign.push(u.origin);return route.abort()}
        if(!p.startsWith('/api/')){
          const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
          return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
        }
        let data=[]
        if(p==='/api/users/profile')data={id:'12',username:'Fixture teacher',role:'TEACHER'}
        else if(p==='/api/courses'){
          if(early&&!scoped){metadataStarted++;await held;metadataDone++}
          data=pack([{id:3,title:'Fixture course'}])
        }
        else if(p==='/api/courses/3'){
          metadataStarted++;if(early)await held;metadataDone++
          data={id:3,title:'Fixture course'}
        } else if(p==='/api/assignments'){
          const n=options.length+1
          options.push(u.searchParams.get('courseId'));params.push([...u.searchParams.keys()].sort())
          assert.equal(u.searchParams.get('page'),'1');assert.equal(u.searchParams.get('size'),'200')
          if((stale||oldFirst)&&n===1)await held
          if(oldFirst&&n===2)await newHeld
          const fail=(recovered&&n===1)||err&&(c==='course-error'?n===1:n<=(scoped?2:1))
          const version=(stale||early||oldFirst)?n:1
          const omit=empty&&!reopened
          data=pack(omit?[]:[1,2].map(id=>({id,title:'Assignment '+id+' v'+version,courseTitle:'Fixture course'})))
          await route.fulfill(fail?{status:500,json:{code:500,message:'fixture failure'}}:{json:{code:200,data}})
          optionsDone++; return
        } else if(/^\/api\/assignments\/[12]\/submissions$/.test(p)){
          const a=Number(p.split('/')[3]);subs.push(a)
          data=pack([1,2].map(i=>({id:a*100+i,studentId:a*10+i,studentName:'Student '+(a*10+i),content:'Text '+(a*10+i),submittedAt:'2026-06-01T12:15:00'})))
        } else if(p==='/api/files/related'){related.push(u.searchParams.get('relatedId'));data=[]}
        else if(/unread.*count/i.test(p))data=0
        else if(/\/api\/(ai|grading)(\/|$)/.test(p)){unexpected.push(p);return route.abort()}
        return route.fulfill({json:{code:200,data}})
      })
      const q=new URLSearchParams()
      if(scoped)q.set('courseId','3')
      if(deep||early||stale||oldFirst){q.set('assignmentId','1');q.set('studentId','11')}
      if(c!=='course-closed')q.set('openPicker','1')
      await page.goto(origin+'/teacher/ai-grading?'+q,{waitUntil:'domcontentloaded'})
      const controls=page.locator('.picker-controls')
      const ab=controls.locator('button').nth(0), sb=controls.locator('button').nth(1)
      const open=()=>page.getByRole('button',{name:'从提交列表选择',exact:true}).click()
      const choose=async(button,label)=>{await button.click();await page.locator('.ui-popover-menu').getByRole('button',{name:label,exact:true}).click()}
      const opts=async()=>{await ab.click();const menu=page.locator('.ui-popover-menu');await menu.waitFor();const out=(await menu.locator('button').allTextContents()).map(x=>x.trim());await ab.click();return out}
      const paint=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      let observed, wantReads=scoped&&!after?2:1
      if(oldFirst){
        await until(()=>options.length===1,'held initial options')
        await open();await until(()=>options.length===2,'held newer options')
        release();await until(()=>optionsDone===1,'old options finished first');await paint()
        if(!after)await until(()=>related.length===1,'old response triggered URL preselection')
        // The later options GET is still held. No URL submission or selectable stale options before it finishes.
        observed=await opts();assert.deepEqual(observed,after?[]:[1,2].map(id=>assignment(id,1,false)))
        assert.deepEqual(subs,after?[]:[1])
        releaseNew();await page.getByText('Text 11',{exact:true}).waitFor();await page.waitForLoadState('networkidle')
        observed=await opts();assert.deepEqual(observed,[1,2].map(id=>assignment(id,2,false)))
        assert.deepEqual(subs,[1]);assert.deepEqual(related,['101']);wantReads=2
      }else if(early||stale){
        // The picker button stays interactive while mount metadata/options wait. Choose via real popovers.
        if(early){await until(()=>metadataStarted>0&&(!scoped&&!after||optionsDone===1),'held metadata');await paint()}
        else await until(()=>options.length===1,'pending mounted options')
        await open()
        const chosen=c==='all-same-assignment'?1:2, sid=chosen*10+2
        await choose(ab,assignment(chosen,early&&!recovered?1:2,scoped));await choose(sb,'Student '+sid)
        await page.getByText('Text '+sid,{exact:true}).waitFor();await until(()=>related.length===1,'manual preview')
        release()
        await until(()=>early?metadataDone>0:optionsDone===2,'older initialization resumed')
        if(!after)await until(()=>related.length===2,'old URL overwrote manual student')
        // Wait for rendered final state and read every available option, not merely the request order.
        if(early&&scoped)await page.locator('nav').getByText('Fixture course',{exact:true}).waitFor()
        await page.waitForLoadState('networkidle');await paint()
        const expected=after?sid:11
        await page.getByText('Text '+expected,{exact:true}).waitFor()
        observed=await opts()
        const v=early?(after?1:2)+Number(recovered):(after?2:1)
        assert.deepEqual(observed,[1,2].map(id=>assignment(id,v,scoped)))
        assert.deepEqual(subs,after?[chosen]:(c==='all-same-assignment'?[1]:[2,1]))
        assert.deepEqual(related,after?[String(chosen*100+2)]:[String(chosen*100+2),'101'])
        wantReads=early?(after?1:2)+Number(recovered):2
      } else {
        if(c==='course-closed'){
          await until(()=>optionsDone===wantReads,'closed picker options')
          await paint();assert.equal(await controls.count(),0);await open()
        }
        await controls.waitFor()
        if(scoped)await page.locator('nav').getByText('Fixture course',{exact:true}).waitFor()
        observed=await opts()
        if(empty||c.endsWith('-reopen')){
          if(err)wantReads=scoped?2:1
          assert.deepEqual(observed,[])
          await page.locator('.modal-header button').click();await controls.waitFor({state:'hidden'})
          reopened=true;await open();wantReads++
          await until(()=>optionsDone===wantReads,'reopen refresh')
          await paint();observed=await opts()
        } else if(c==='course-error')wantReads=2
        assert.deepEqual(observed,[1,2].map(id=>assignment(id,1,scoped)))
        if(deep) {await page.getByText('Text 11',{exact:true}).waitFor();assert.deepEqual(subs,[1]);assert.deepEqual(related,['101'])}
        else assert.deepEqual(subs,[])
      }
      assert.deepEqual(options,Array(wantReads).fill(scoped?'3':null))
      for(const keys of params)assert.deepEqual(keys,scoped?['courseId','page','size']:['page','size'])
      assert.deepEqual([writes,errors,foreign,unexpected],[[],[],[],[]])
      console.log('PASS',c,mode,JSON.stringify({optionReads:options.length,scope:scoped?'3':'all',labels:observed,submissions:subs,attachments:related}))
    }catch(e){throw new Error(c+' '+mode+': '+e.message,{cause:e})}
    finally{release();releaseNew();await page.close()}
  }}finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
