// Real compiled route; all API responses and records are local synthetic fixtures.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [directory, mode, ...chosen] = process.argv.slice(2)
assert(directory && ['before','after'].includes(mode))
const fixed = mode === 'after', dist = path.resolve(directory), origin='http://127.0.0.1:39778'
const cases = ['walk','filtered','category','retry','wrong-page','leave','revisit','withdraw','enroll','covers','single','shrink']
const mine='/api/students/my-courses/paged', catalog='/api/courses'
const course = n => ({id:n, title:'Fixture course '+String(n).padStart(3,'0'), teacherName:'Fixture', category:n>12?'Science':'Arts', progress:n>12?100:0})
const pack = (rows,page,size,total) => ({items:rows, page, size, total, totalPages:Math.ceil(total/size)})
async function run(browser, scenario) {
  const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce', viewport:{width:1440,height:960}})
  const p=await ctx.newPage(), calls=[],files=[], errors=[], rows=Array.from({length:scenario==='single'?1:27},(_,i)=>course(i+1))
  const extra=course(80), zh=scenario==='retry', loc=zh?'zh-CN':'en-US'
  let unblock
  const held=new Promise(r=>unblock=r)
  try {
    p.setDefaultTimeout(8000)
    p.on('pageerror',err=>errors.push(err.message))
    await p.addInitScript(locale=>{
      localStorage.setItem('locale',locale);localStorage.setItem('token','fixture-only')
      window.EventSource=class{close(){}addEventListener(){}}
      window.revokedCovers=[];const revoke=URL.revokeObjectURL.bind(URL)
      URL.revokeObjectURL=url=>{window.revokedCovers.push(url);return revoke(url)}
    },loc)
    await p.routeWebSocket('**/*',s=>s.close())
    await p.route('**/*',async rt=>{
      const r=rt.request(),u=new URL(r.url()),k=u.pathname,m=r.method(),q=u.searchParams
      if(u.origin!==origin){errors.push(u.origin);return rt.abort()}
      if(!k.startsWith('/api/')){const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return m==='GET'&&file.startsWith(dist+path.sep)?rt.fulfill({path:file}):rt.abort()}
      const ok=data=>rt.fulfill({json:{code:200,data}})
      if(k===mine) {
        if(q.get('size')==='1000')return ok(pack([],1,1000,0)) // app shell's independent chat request
        const n=Number(q.get('page') || 1)
        assert.equal(m,'GET');assert.equal(q.has('q'),false)
        if(u.search)assert.equal(q.get('size'),'12')
        calls.push(u.search?'page'+n:'refresh')
        if(scenario==='revisit' && n===1 && calls.filter(x=>x==='page1').length===2)
          return rt.fulfill({status:503,json:{message:'Fixture revisit read failed'}})
        if(n===2 && calls.filter(x=>x==='page2').length===1){
          if(scenario==='leave')await held
          if(scenario==='retry')return rt.fulfill({status:503,json:{message:'Fixture temporary failure'}})
          if(scenario==='wrong-page')return ok(pack(rows.slice(0,12),1,12,rows.length))
          if(scenario==='shrink')rows.splice(7)
        }
        const at=Math.min(n,Math.max(1,Math.ceil(rows.length/12)))
        const slice=rows.slice((at-1)*12,at*12)
        if(scenario==='covers' && slice.length)slice[0]={...slice[0],coverImage:'cover'+slice[0].id}
        return ok(pack(slice,at,12,rows.length))
      }
      if(k===catalog){assert.equal(m,'GET');calls.push('catalog');return ok(pack([course(1),course(13),extra],1,20,3))}
      if(k==='/api/courses/80/enrollment-status'){assert.equal(m,'GET');calls.push('check80');return ok(rows.some(x=>x.id===80))}
      if(k==='/api/courses/13/unenroll'||k==='/api/courses/13/enroll'||k==='/api/courses/80/enroll'){
        const id=Number(k.split('/')[3]);calls.push(m+id)
        if(id===13){assert.equal(m,'DELETE');rows.splice(rows.findIndex(x=>x.id===13),1)}
        else{assert.equal(m,'POST');rows.push(extra)}
        return rt.fulfill({json:{code:200,message:'OK'}})
      }
      if(k.startsWith('/api/files/')){files.push(k);assert.equal(m,'GET');assert.match(k,/^\/api\/files\/cover(1|13)\/preview$/)
        return rt.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/DVkAAAAASUVORK5CYII=','base64')})}
      if(m!=='GET' || k.endsWith('/enrollment-status')){errors.push(m+' '+k);return rt.abort()}
      if(k==='/api/users/profile')return ok({id:42,role:'STUDENT',username:'Fixture'})
      if(k==='/api/students/dashboard')return ok({stats:{},recentCourses:[{...course(99),title:'Separate dashboard course'}],pendingAssignments:[]})
      return ok(/unread.*count/i.test(k)?0:[])
    })
    const main=p.getByRole('main'),btn=(name)=>main.getByRole('button',{name,exact:true})
    const next=btn(zh?'下一页':'Next page'),prev=btn(zh?'上一页':'Previous page')
    const heading=n=>main.getByRole('heading',{name:course(n).title,exact:true})
    const cards=()=>main.locator('h3').filter({hasText:/^Fixture course \d+$/}).allTextContents()
    const expectPage=async n=>{
      const slice=rows.slice((n-1)*12,n*12)
      await heading(slice[0].id).waitFor();assert.deepEqual(await cards(), slice.map(x=>x.title))
    }
    const stats=main.locator('.grid').first().locator('.text-3xl.font-bold')
    const choose=async (current,choice)=>{
      await btn(current).click()
      await p.locator('.ui-popover-menu').getByRole('button',{name:choice,exact:true}).click()
    }
    const browse=()=>btn(zh?'浏览课程':'Browse Courses').click()
    const modal=p.locator('.modal-shell'), close=()=>modal.getByRole('button',{name:'Close',exact:true}).click()
    const catalogButton=(id,name)=>modal.locator('.course-store-card').filter({has:p.getByRole('heading',{name:course(id).title,exact:true})}).getByRole('button',{name,exact:true})
    await p.goto(origin+'/student/courses',{waitUntil:'domcontentloaded'});await expectPage(1)
    await p.waitForFunction(() => performance.getEntriesByType('resource').some(e => new URL(e.name).pathname === '/api/courses'))
    assert.deepEqual(calls,['page1','catalog'])
    if(!fixed||scenario==='single'){
      assert.equal(await next.count(),0);assert.equal(await heading(13).count(),0)
      if(scenario==='single'){await browse();await catalogButton(13,'Enroll').waitFor();assert.deepEqual(calls,['page1','catalog'])}
    } else {
      await next.waitFor();assert.ok(await prev.isDisabled())
      if(scenario==='filtered'){
        const input=main.getByRole('textbox').first();await input.fill(course(15).title)
        await main.getByText('No courses on this page match your filters.',{exact:true}).waitFor()
        assert.equal(await btn('Go to Course Store').count(),0);assert.deepEqual(calls,['page1','catalog'])
        await next.click();await heading(15).waitFor();assert.deepEqual(await cards(),[course(15).title]);assert.equal(await input.inputValue(),course(15).title)
        await main.getByText('Summaries, search and filters apply to the current page.',{exact:true}).waitFor()
        assert.deepEqual(calls,['page1','catalog','page2'])
      } else if(scenario==='category') {
        await choose('All Categories','Arts')
        await next.click()
        await main.getByText('No courses on this page match your filters.',{exact:true}).waitFor()
        await btn('Arts').waitFor();assert.deepEqual(await stats.allTextContents(),['0','12','100.0%'])
        await choose('Arts','All Categories');await expectPage(2)
        assert.deepEqual(calls,['page1','catalog','page2'])
      } else if(scenario==='leave') {
        const send=p.waitForRequest(r=>r.url().includes('my-courses/paged?page=2'))
        await next.evaluate(b=>{b.click();b.click()});await send
        await main.getByText('Loading my courses...',{exact:true}).waitFor();assert.ok(await next.isDisabled());assert.deepEqual(calls,['page1','catalog','page2'])
        await p.getByRole('button',{name:'Dashboard',exact:true}).first().click();await p.waitForURL('**/student/dashboard')
        await p.getByRole('heading',{name:'Separate dashboard course'}).waitFor()
        await p.getByRole('button',{name:'My Courses',exact:true}).first().click();await p.waitForURL('**/student/courses');await expectPage(1)
        const done=p.waitForResponse(r=>new URL(r.url()).pathname===mine&&new URL(r.url()).searchParams.get('page')==='2')
        unblock();await done;await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
        await expectPage(1);assert.deepEqual(calls,['page1','catalog','page2','page1','catalog'])
      } else {
        let oldCover
        if(scenario==='covers'){const img=main.getByRole('img',{name:course(1).title});await img.waitFor();oldCover=await img.getAttribute('src');assert(oldCover.startsWith('blob:'))}
        await next.evaluate(b=>{b.click();b.click()})
        if(scenario==='retry' || scenario==='wrong-page'){
          await main.getByRole('alert').getByText(zh?'第 2 页加载失败，仍显示原页。':'Could not load page 2. Your current page is still shown.',{exact:true}).waitFor()
          await expectPage(1);assert.deepEqual(calls,['page1','catalog','page2'])
          if(scenario==='wrong-page'){
            await browse();await catalogButton(1,'Unenroll').waitFor();await catalogButton(13,'Check enrollment').waitFor()
            await close();assert.deepEqual(calls,['page1','catalog','page2'])
          }
          await main.getByRole('alert').getByRole('button',{name:zh?'重试':'Retry',exact:true}).click()
          await expectPage(2);assert.deepEqual(calls,['page1','catalog','page2','page2'])
        } else if(scenario==='shrink') {
          await next.waitFor({state:'hidden'});await expectPage(1);assert.deepEqual(calls,['page1','catalog','page2'])
        } else {
          await expectPage(2);assert.deepEqual(calls,['page1','catalog','page2'])
          if(scenario==='walk'){
            await next.click();await expectPage(3);assert.ok(await next.isDisabled())
            await prev.click();await expectPage(2);await prev.click();await expectPage(1);assert.ok(await prev.isDisabled())
            assert.deepEqual(calls,['page1','catalog','page2','page3','page2','page1'])
          } else if(scenario==='revisit'){
            await p.getByRole('button',{name:'Dashboard',exact:true}).first().click();await p.waitForURL('**/student/dashboard')
            await p.getByRole('heading',{name:'Separate dashboard course'}).waitFor()
            await p.getByRole('button',{name:'My Courses',exact:true}).first().click();await p.waitForURL('**/student/courses')
            await main.getByText('Could not refresh your courses. Showing the previously loaded page 2. Retry to load page 1.',{exact:true}).waitFor()
            await expectPage(2);assert.ok(await prev.isDisabled());assert.ok(await next.isDisabled())
            await browse();await catalogButton(1,'Check enrollment').waitFor();await close()
            await main.getByRole('alert').getByRole('button',{name:'Retry',exact:true}).click()
            await expectPage(1);assert.equal(await main.getByRole('alert').count(),0)
            assert.deepEqual(calls,['page1','catalog','page2','page1','catalog','page1'])
          } else if(scenario==='covers'){
            const img=main.getByRole('img',{name:course(13).title});await img.waitFor()
            assert.notEqual(await img.getAttribute('src'),oldCover)
            assert.equal(await p.evaluate(url=>window.revokedCovers.includes(url),oldCover),true)
            assert.deepEqual(files,['/api/files/cover1/preview','/api/files/cover13/preview'])
          } else {
            await browse()
            await catalogButton(1,'Check enrollment').waitFor()
            await catalogButton(13,'Unenroll').waitFor()
            if(scenario==='withdraw'){
              p.once('dialog',d=>d.accept());await catalogButton(13,'Unenroll').click()
            }else{await catalogButton(80,'Check enrollment').click();await catalogButton(80,'Enroll').click()}
            await catalogButton(1,'Unenroll').waitFor()
            await catalogButton(13,'Check enrollment').waitFor()
            await close();await expectPage(1);assert.ok(await prev.isDisabled())
            assert.deepEqual(calls,['page1','catalog','page2',...(scenario==='withdraw'?['DELETE13']:['check80','POST80']),'refresh'])
          }
        }
      }
    }
    assert.deepEqual(errors,[]);console.log(JSON.stringify({mode,scenario,calls,files}))
  } finally {unblock();await ctx.close()}
}
;(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
try{for(const s of chosen.length?chosen:cases){assert(cases.includes(s));await run(browser,s)}}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
