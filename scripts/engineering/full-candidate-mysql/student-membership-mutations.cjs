// Real /student/courses, intercepted synthetic records only; one preassigned fixture key.
// node student-membership-mutations.cjs DIST before|after [scenario ...]
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [directory, mode, ...selected] = process.argv.slice(2)
assert(directory && ['before', 'after'].includes(mode))
const fixed = mode === 'after', dist = path.resolve(directory), origin = 'http://127.0.0.1:39772'
const own = '/api/students/my-courses/paged', catalog = '/api/courses', change = catalog + '/73/enroll'
const cases = ['key-http', 'key-business', 'withdraw-refused', 'malformed-receipt',
  'enroll-readback', 'withdraw-readback', 'leave-write', 'revisit-read']
const pageOf = (items, size) => ({items, page:1, size, total:items.length, totalPages:1})
function latch() { let release; const promise=new Promise(r=>release=r); return {promise,release} }

async function run(browser, scenario) {
  const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:960}})
  const p=await ctx.newPage(), calls=[], errors=[], gate=latch()
  const keyed=scenario.startsWith('key-'), withdraw=scenario.startsWith('withdraw')
  const readback=scenario.endsWith('readback'), revisit=scenario==='revisit-read', leave=scenario==='leave-write'
  const en=!(leave || revisit || withdraw), lang=en?'en-US':'zh-CN'
  const course={id:73,title:'Fixture target',teacherName:'Fixture',requireEnrollKey:keyed}
  const separate={id:82,title:'Fixture own course',teacherName:'Teacher',progress:40}
  const key='assigned-fixture-entry', submit=en?'Enroll':'加入课程', remove=en?'Unenroll':'退课'
  const dialogTitle=en?'Enter Enroll Key':'输入入课密钥', storeTitle=en?'Course Store':'课程商店'
  const addMessage=en?'Enrolled successfully.':'报名成功！'
  let enrolled=withdraw, mutations=0, refreshes=0
  try {
    p.setDefaultTimeout(12000)
    p.on('pageerror',err=>errors.push(err.message))
    await p.addInitScript(lang=>{
      localStorage.setItem('token','fixture-only');localStorage.setItem('locale',lang)
      window.EventSource=class{close(){}addEventListener(){}}
      const open=XMLHttpRequest.prototype.open
      window.doneMarks=[]
      XMLHttpRequest.prototype.open=function(method,url,...args) {
        const u=new URL(url,location.href),mark=method+' '+u.pathname+u.search
        this.addEventListener('loadend',()=>window.doneMarks.push(mark),{once:true})
        return open.call(this,method,url,...args)
      }
    },lang)
    await p.routeWebSocket('**/*',w=>w.close())
    await p.route('**/*',async rt=>{
      const req=rt.request(),u=new URL(req.url()),k=u.pathname,m=req.method()
      if(u.origin!==origin){errors.push('unexpected origin');return rt.abort()}
      if(!k.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return m==='GET' && f.startsWith(dist+path.sep)?rt.fulfill({path:f}):rt.abort()
      }
      const ok=data=>rt.fulfill({json:{code:200,data}})
      if(k===change && m===(withdraw?'DELETE':'POST')){
        assert.equal(u.search,'');assert.equal(req.headers().authorization,'Bearer fixture-only')
        if(keyed)assert.ok(JSON.stringify(req.postDataJSON())===JSON.stringify({enrollKey:key}),'Only the assigned key should be submitted')
        else assert.equal(req.postData(),null)
        mutations++;calls.push(m)
        if(mutations===1 && (leave || scenario==='key-http'))await gate.promise
        if(mutations===1 && scenario==='key-http')return rt.fulfill({status:503,json:{message:'Fixture service unavailable'}})
        if(mutations===1 && scenario==='key-business')return rt.fulfill({json:{code:409,message:'Fixture change declined'}})
        if(mutations===1 && scenario==='withdraw-refused')return rt.fulfill({json:{code:409,message:'Fixture change declined',data:null}})
        if(mutations===1 && scenario==='malformed-receipt')return rt.fulfill({json:{}})
        enrolled=!withdraw
        // Both shapes produced by the Void contract: NON_NULL omits the data field.
        return (withdraw || scenario==='key-http')?ok(null):rt.fulfill({json:{code:200,message:'Success'}})
      }
      if(m!=='GET'){errors.push(m+' '+k);return rt.abort()}
      if(k==='/api/users/profile')return ok({id:42,role:'STUDENT',username:'Fixture'})
      if(k==='/api/students/dashboard')return ok({stats:{},recentCourses:[{...separate,title:'Fixture dashboard course'}],pendingAssignments:[]})
      if(k===own){
        // A separate chat-contact lookup must not count as the page refresh.
        if(u.searchParams.get('size')==='1000')return ok(pageOf([],1000))
        if(u.search){assert.deepEqual([...u.searchParams].sort(),[['page','1'],['size','12']]);calls.push('page')}
        else{
          calls.push('refresh');refreshes++
          if(readback && refreshes===1){
            if(scenario==='enroll-readback')return rt.fulfill({status:503,json:{message:'Fixture read unavailable'}})
            return ok({items:[null]})
          }
          if(readback && refreshes===2 || revisit && refreshes===1)await gate.promise
          if(revisit && refreshes===1)return rt.fulfill({status:503,json:{message:'Old fixture read error'}})
        }
        const other=scenario==='enroll-readback'?[]:[separate]
        return ok(pageOf(enrolled?[course,...other]:other,12))
      }
      if(k===catalog){
        assert.deepEqual([...u.searchParams].sort(),[['page','1'],['size','20']]);calls.push('catalog')
        return ok(pageOf([course],20))
      }
      return ok(/unread.*count/i.test(k)?0:k.endsWith('/paged')?pageOf([],12):[])
    })
    const modal=name=>p.locator('.modal-shell').filter({has:p.getByRole('heading',{name,exact:true})})
    const store=modal(storeTitle), form=modal(dialogTitle), input=form.locator('input[type="password"]')
    const row=store.locator('.course-store-card').filter({has:p.getByRole('heading',{name:course.title,exact:true})})
    const button=name=>row.getByRole('button',{name,exact:true})
    const keySubmit=form.getByRole('button',{name:submit,exact:true})
    const retry=store.getByRole('button',{name:en?'Retry':'重试',exact:true})
    const action=withdraw?'DELETE':'POST', beforeButton=withdraw?remove:submit, afterButton=withdraw?submit:remove
    const browse=()=>p.getByRole('button',{name:en?'Browse Courses':'浏览课程',exact:true}).click({noWaitAfter:true})
    const close=()=>store.getByRole('button',{name:en?'Close':'关闭',exact:true}).click()
    const done=async(mark,n=1)=>{
      await p.waitForFunction(([m,c])=>window.doneMarks.filter(v=>v===m).length>=c,[mark,n])
      await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    }
    const waitCount=(get,n)=>new Promise((resolve,reject)=>{
      const end=Date.now()+12000
      function poll(){if(get()>=n)return resolve();if(Date.now()>end)return reject(new Error('Request did not start: '+scenario));setTimeout(poll,15)}
      poll()
    })
    const navigateAway=async()=>{
      await close();await p.getByRole('button',{name:/^(工作台|仪表盘)$/}).first().click()
      await p.waitForURL('**/student/dashboard');await p.getByRole('heading',{name:'Fixture dashboard course'}).waitFor()
    }
    await p.goto(origin+'/student/courses',{waitUntil:'domcontentloaded'})
    await browse();await button(beforeButton).waitFor()
    assert.deepEqual(calls,['page','catalog'])
    if(keyed){
      // Explicit cancellation resets the field without any network mutation.
      await button(submit).click();await input.fill(key)
      await form.getByRole('button',{name:'Cancel',exact:true}).click()
      await button(submit).click();assert.equal(await input.inputValue(),'');await input.fill(key)
      if(fixed && scenario==='key-http')await keySubmit.evaluate(b=>{b.click();b.click()})
      else await keySubmit.click()
      if(scenario==='key-http'){
        await waitCount(()=>mutations,1)
        assert.equal(await keySubmit.isDisabled(),true)
        gate.release()
      }
    }else{
      if(withdraw){
        p.once('dialog',d=>d.dismiss());await button(remove).click();assert.equal(mutations,0)
        p.once('dialog',d=>d.accept())
      }
      await button(beforeButton).click()
    }
    if(leave){
      await waitCount(()=>mutations,1);await navigateAway();gate.release();await done(action+' '+change)
      if(fixed){
        assert.equal(refreshes,0)
        assert.equal(await p.getByText(addMessage,{exact:true}).count(),0)
      }else await done('GET '+own)
      assert.deepEqual(calls,['page','catalog','POST',...(fixed?[]:['refresh'])])
    }else if(revisit){
      await waitCount(()=>refreshes,1);await navigateAway()
      await p.getByRole('button',{name:'我的课程',exact:true}).first().click()
      await p.waitForURL('**/student/courses');await p.getByRole('heading',{name:separate.title,exact:true}).waitFor()
      await browse();await button(remove).waitFor()
      gate.release();await done('GET '+own)
      assert.equal(await retry.count(),0);await button(remove).waitFor()
      if(fixed)assert.equal(await p.getByText('Old fixture read error',{exact:true}).count(),0)
      else await p.getByText('Old fixture read error',{exact:true}).first().waitFor()
      assert.deepEqual(calls,['page','catalog','POST','refresh','page','catalog'])
    }else if(readback){
      await done('GET '+own)
      if(fixed){
        await retry.waitFor();assert.equal(await button(beforeButton).isDisabled(),true)
        await close()
        const pageRetry=p.getByRole('main').getByRole('button',{name:en?'Retry':'重试',exact:true})
        await pageRetry.waitFor()
        if(en)assert.equal(await p.getByRole('heading',{name:'No courses found',exact:true}).count(),0)
        assert.equal(refreshes,1)
        if(withdraw){
          await browse();await retry.evaluate(b=>{b.click();b.click()})
        }else{
          await pageRetry.evaluate(b=>{b.click();b.click()});await browse()
        }
        await waitCount(()=>refreshes,2)
        assert.equal(await button(beforeButton).isDisabled(),true);assert.equal(mutations,1)
        gate.release();await done('GET '+own,2);await button(afterButton).waitFor()
        assert.equal(await button(afterButton).isDisabled(),false);assert.equal(await retry.count(),0)
      }else{
        // Existing view silently unlocks the old card; never click its stale mutation.
        assert.equal(await retry.count(),0)
        if(scenario==='enroll-readback')assert.equal(await button(beforeButton).isEnabled(),true)
      }
      assert.deepEqual(calls,['page','catalog',action,'refresh',...(fixed?['refresh']:[])])
    }else{
      await done(action+' '+change)
      if(!fixed){
        await done('GET '+own)
        if(keyed)await form.waitFor({state:'hidden'})
        assert.deepEqual(calls,['page','catalog',action,'refresh'])
      }else{
        assert.deepEqual(calls,['page','catalog',action])
        await button(beforeButton).waitFor()
        const message=scenario==='key-http'?'Fixture service unavailable':scenario==='malformed-receipt'?'Enrollment failed.':'Fixture change declined'
        await p.getByText(message,{exact:true}).first().waitFor()
        if(keyed){
          assert.ok((await input.inputValue())===key,'Failed enrollment should retain the entered key')
          await keySubmit.click()
        }else{
          if(withdraw)p.once('dialog',d=>d.accept())
          await button(beforeButton).click()
        }
        await done('GET '+own);await button(afterButton).waitFor()
        assert.equal(await button(afterButton).isEnabled(),true)
        if(keyed)await form.waitFor({state:'hidden'})
        assert.deepEqual(calls,['page','catalog',action,action,'refresh'])
      }
    }
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode,scenario,locale:lang,calls}))
  } finally { gate.release();await ctx.close() }
}
;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
  try{for(const s of selected.length?selected:cases){assert(cases.includes(s));await run(browser,s)}}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
