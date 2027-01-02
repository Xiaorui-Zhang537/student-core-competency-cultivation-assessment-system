// Loopback compiled 404 route; every API call intercepted, no real identities/services.
const A=require('node:assert/strict'),path=require('node:path'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [directory,mode,...selected]=process.argv.slice(2);A(directory&&['before','after'].includes(mode))
const fixed=mode==='after',dist=path.resolve(directory),origin='http://127.0.0.1:39878',missing='/expired-course-bookmark%20%E8%AF%BE%E7%A8%8B?x=one%26two#anchor'
const roles=['STUDENT','TEACHER'],cases=['missing','button-course','enter-course','clear-blank','help','special-chars','grade']
const tick=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
async function run(b,role,name){
  const ctx=await b.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:960}}),p=await ctx.newPage()
  const unexpected=[],errors=[],mainRequests=[],roleRoute='/'+role.toLowerCase()
  p.setDefaultTimeout(10000)
  try{
    await p.addInitScript(()=>{
      localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only')
      window.EventSource=class{close(){}addEventListener(){}}
      window.navCalls=[]
      for(const key of ['pushState','replaceState']){
        const old=history[key];history[key]=function(...args){navCalls.push([key,args[2]]);return old.apply(this,args)}
      }
      window.formSubmissions=0
      document.addEventListener('submit',()=>window.formSubmissions++,true)
    })
    p.on('pageerror',e=>errors.push(e.message))
    await p.routeWebSocket('**/*',w=>w.close())
    await p.route('**/*',async rt=>{
      const req=rt.request(),u=new URL(req.url()),k=u.pathname
      if(req.method()!=='GET'||u.origin!==origin){unexpected.push(req.method()+' '+u.origin);return rt.abort()}
      if(req.isNavigationRequest()&&req.frame()===p.mainFrame()) mainRequests.push(u.pathname)
      if(!k.startsWith('/api/')){
        const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return file.startsWith(dist+path.sep)?rt.fulfill({path:file}):rt.abort()
      }
      const ok=data=>rt.fulfill({json:{code:200,data}}),pack=(items,pg=1,size=12)=>({items,page:pg,size,total:items.length,totalPages:1})
      if(k==='/api/users/profile')return ok({id:'32',role,username:'Fixture'})
      if(k==='/api/students/my-courses/paged')return ok(pack([{id:30,title:'Course fixture',progress:20}],1,Number(u.searchParams.get('size')||12)))
      if(k==='/api/courses')return ok(pack([],1,20))
      if(k==='/api/students/dashboard')return ok({stats:{activeCourses:1},recentCourses:[{id:30,title:'Dashboard fixture'}],pendingAssignments:[]})
      if(k.includes('dashboard'))return ok({stats:{},recentCourses:[],pendingAssignments:[]})
      return ok(/unread.*count/i.test(k)?0:k.includes('/paged')?pack([]):[])
    })
    await p.goto(origin+missing,{waitUntil:'domcontentloaded'})
    const box=p.getByRole('textbox'),button=p.getByRole('button',{name:'搜索',exact:true})
    await p.getByRole('heading',{name:'尝试搜索您需要的内容',exact:true}).waitFor()
    if(!fixed){
      A.equal(await box.count(),0);A.equal(await p.locator('glasssearchinput').count(),1);A.equal(await button.isDisabled(),true)
      A.equal(await p.evaluate(()=>formSubmissions),0);A.equal(p.url(),origin+missing)
    }else{
      await box.waitFor();A.equal(await p.locator('glasssearchinput').count(),0);A.equal(await button.isDisabled(),true)
      A.equal(await button.getAttribute('type'),'submit');A.equal(await box.getAttribute('placeholder'),'搜索课程、作业、学生...')
      const submit=async(q,key,target)=>{
        await box.fill(q);A.equal(await button.isEnabled(),true)
        if(key==='click')await button.click();else await box.press('Enter')
        await p.waitForURL(origin+target);await tick(p)
        A.equal(await p.evaluate(()=>formSubmissions),1)
        A.equal(new URL(p.url()).search,'');A.equal(new URL(p.url()).hash,'')
        A.equal(mainRequests.length,1)
        const changes=await p.evaluate(()=>navCalls);A.ok(changes.some(x=>new URL(x[1],origin).pathname===target),JSON.stringify(changes))
      }
      if(name==='missing'){
        A.equal(await box.inputValue(),'');await box.press('Enter');await tick(p);A.equal(p.url(),origin+missing);A.equal(await p.evaluate(()=>formSubmissions),0)
      }else if(name==='button-course'){await submit(' 课程 & AI #1? ','click',roleRoute+'/courses')}
      else if(name==='enter-course'){await submit(' COURSES & <text> ','enter',roleRoute+'/courses')}
      else if(name==='clear-blank'){
        await box.fill('课程');A.equal(await button.isEnabled(),true)
        await p.getByRole('button',{name:'清空',exact:true}).click();A.equal(await box.inputValue(),'');A.equal(await button.isDisabled(),true)
        await box.fill('   ');A.equal(await button.isDisabled(),true);await box.press('Enter');await tick(p);A.equal(p.url(),origin+missing);A.equal(await p.evaluate(()=>formSubmissions),0)
      }else if(name==='help'){await submit('help?source=%23&next=fixture','enter',roleRoute+'/help')}
      else if(name==='special-chars'){await submit('无匹配 & # ? 中文','click',roleRoute+'/dashboard')}
      else if(name==='grade'){await submit(' grade & score ','enter',role==='STUDENT'?'/student/analysis':'/teacher/analytics')}
    }
    A.equal(mainRequests.length,1);A.deepEqual(unexpected,[])
    // Destination has its own data-dependent logic; the 404 interaction must not throw.
    A.deepEqual(errors,[])
    console.log('PASS',mode,role,name,JSON.stringify({url:new URL(p.url()).pathname,submissions:await p.evaluate(()=>formSubmissions),mainRequests:mainRequests.length}))
  }finally{await ctx.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});try{for(const role of roles)for(const name of selected.length?selected:fixed?cases:['missing']){A(cases.includes(name));await run(b,role,name)}}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})

