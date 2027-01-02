// Production frontend on the teacher's read-only basic-information route. All network reads are synthetic.
const assert=require('node:assert/strict'), fs=require('node:fs/promises'), path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=path.resolve(process.argv[2]), before=process.argv[3]==='before'
assert(['before','after'].includes(process.argv[3]))
const origin='http://127.0.0.1:31424', route='/teacher/profile/basic'
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2'}
const base={id:'71',username:'fixture-teacher',nickname:'Fixture Nickname',role:'TEACHER',teacherNo:'T-007',school:'Fixture School',email:'teacher@example.test',emailVerified:true}
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']})
 try {
  for(const name of (process.argv.includes('--smoke') ? ['recover','malformed','unverified'] : ['normal','unverified','unknown','recover','malformed','leave',...(!before?['malformed-flag']:[])])){
   const zh=name==='malformed', page=await browser.newPage({serviceWorkers:'block'}), reads=[],errors=[],writes=[],pending=[]
   page.setDefaultTimeout(45000)
   const result=(r,data,status=200)=>r.fulfill({status,json:{code:status,message:'synthetic',data}})
   page.on('pageerror',e=>errors.push(e.message))
   await page.addInitScript(locale=>{localStorage.setItem('token','fixture');localStorage.setItem('locale',locale)},zh?'zh-CN':'en-US')
   await page.route('**/*',async r=>{
    const u=new URL(r.request().url())
    if(u.origin!==origin)return r.abort()
    if(u.pathname.startsWith('/api/')){
     if(r.request().method()!=='GET'){writes.push(r.request().method()+' '+u.pathname);return r.abort()}
     if(u.pathname==='/api/users/profile'){
      reads.push(u.pathname)
      if(reads.length===1)return result(r,base) // bootstrap, independent of this page's own read
      if(reads.length===2 || (reads.length===3 && name==='recover')){pending.push(r);return}
      return result(r,base)
     }
     return result(r,/unread.*count/i.test(u.pathname)?0:[])
    }
    const f=path.resolve(dist,'.'+(path.extname(u.pathname)?u.pathname:'/index.html'))
    if(!f.startsWith(dist+path.sep))return r.abort()
    try{return await r.fulfill({contentType:mime[path.extname(f)]||'application/octet-stream',body:await fs.readFile(f)})}catch{return r.fulfill({status:404,body:''})}
   })
   async function next(){const end=Date.now()+45000;while(!pending.length){assert(Date.now()<end,'missing read');await new Promise(r=>setTimeout(r,10))}return pending.shift()}
   try {
    await page.goto(origin+route,{waitUntil:'domcontentloaded'})
    const held=await next()
    const unverified=page.getByText(zh?'未验证':'Not verified',{exact:true})
    const ready=page.getByRole('heading',{name:zh?'个人信息':'Profile Info',exact:true})
    const loading=page.getByRole('status').filter({hasText:zh?'加载':'Loading'}),retry=page.getByRole('button',{name:zh?'重试':'Retry',exact:true})
    if(before) await unverified.waitFor()
    else {await loading.waitFor();assert.equal(await ready.count(),0);assert.equal(await unverified.count(),0)}
    if(name==='leave'){
     await page.getByRole('button',{name:'Edit',exact:true}).click()
     await page.waitForURL(origin+'/teacher/profile')
     await result(held,{...base,nickname:'Discarded old response'})
     await page.waitForFunction(()=>document.body.innerText.includes('Fixture School'))
     assert.equal(await page.getByText('Discarded old response',{exact:true}).count(),0)
    }else if(name==='recover'||name==='malformed'){
     const delivered=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/users/profile')
     if(name==='recover')await result(held,null,503);else await result(held,null)
     await (await delivered).finished();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
     if(before){
      assert.equal(await retry.count(),0);assert(await unverified.isVisible())
     }else{
      const alert=page.getByRole('alert').filter({hasText:zh?'暂时无法加载个人资料。':'Could not load your profile.'})
      await alert.waitFor();assert.equal(await unverified.count(),0);assert.equal(await ready.count(),0)
      // Even two synchronous activations before Vue flushes yield just one GET.
      await retry.evaluate(b=>{b.click();b.click()})
      if(name==='recover'){const r=await next();await loading.waitFor();assert.equal(await retry.count(),0);await result(r,base)}
      await ready.waitFor();assert(await page.getByText('Fixture School',{exact:true}).isVisible())
      assert(await page.getByText(zh?'已验证':'Verified',{exact:true}).isVisible());assert.equal(await retry.count(),0)
     }
    }else{
     const data={...base,emailVerified:name==='normal'};if(name==='unknown')delete data.emailVerified; if(name==='malformed-flag')data.emailVerified='false'
     await result(held,data);await page.getByText('Fixture School',{exact:true}).waitFor();assert(await ready.isVisible())
     assert.equal(await unverified.count(),name==='unverified'||(before&&name==='unknown')?1:0)
     assert.equal(await page.getByText('Verified',{exact:true}).count(),name==='normal'?1:0)
    }
    assert.equal(reads.length,name==='leave'?3:(!before&&['recover','malformed'].includes(name)?3:2))
    assert.deepEqual(errors,[])
    assert.deepEqual(writes,[])
    console.log(JSON.stringify({scenario:name,mode:before?'before':'after',profileReadsIncludingBootstrap:reads.length,writes:writes.length,pageErrors:errors.length}))
   }finally{await page.close()}
  }
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
