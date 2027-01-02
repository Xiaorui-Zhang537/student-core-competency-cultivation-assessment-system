// Run with: node student-course-detail-retry.cjs <dist> before|after [--smoke].
// All browser traffic intercepted. No real credentials, services or course records.
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const [dir, mode, flag] = process.argv.slice(2)
assert(dir && ['before','after'].includes(mode) && (!flag || flag === '--smoke'))
const dist = path.resolve(dir), fixed = mode === 'after', origin = 'http://127.0.0.1:39872'
const cases = [
  {n:'503 twice then recover',seq:[503,503,200],retry:true},
  {n:'transport error then recover',seq:[0,200],retry:true,zh:true},
  {n:'request timeout',seq:[408,200],retry:true}, {n:'throttled',seq:[429,200],retry:true},
  {n:'business envelope 503',seq:['env503',200],retry:true},
  {n:'unmount during recovery',seq:[503,'gate'],retry:true,leave:true},
  {n:'transient then missing',seq:[503,400],retry:true},
  {n:'HTTP 400 with course-not-found 1200',seq:[400]},
  {n:'HTTP 404',seq:[404]}, {n:'HTTP 403',seq:[403]},
  {n:'null body',seq:['null']}, {n:'lessons-only outage',seq:[200],lesson503:true},
  {n:'healthy entry',seq:[200]}
]
async function run(browser,s){
  const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(10000)
  let d=0,l=0,waiting,release, gateSeen = new Promise(r=>waiting=r)
  const fan=[],writes=[],errors=[]
  try {
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(loc=>{localStorage.setItem('locale',loc);localStorage.setItem('token','synthetic-course-reader')},s.zh?'zh-CN':'en-US')
    await page.route('**/*',async r=>{
      const url=new URL(r.request().url()), p=url.pathname
      if(url.origin!==origin)return r.abort()
      if(r.request().method()!=='GET'){writes.push(p);return r.abort()}
      if(!p.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
        return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
      }
      const send=(data=null,status=200,code=status)=>r.fulfill({status,json:{data,code,message:status===200&&code===200?'ok':'synthetic failure'}})
      let m=p.match(/^\/api\/courses\/(7|8)$/)
      if(m){
        if(m[1]==='8')return send({id:8,title:'Other course'})
        const x=s.seq[d++]
        if(x==='gate'){waiting();await new Promise(resolve=>release=resolve);return send({id:7,title:'Obsolete course'})}
        if(x===0)return r.abort('connectionreset')
        if(x==='null')return send(null)
        if(x==='env503')return send(null,200,503)
        return x===200?send({id:7,title:'Recovered course'}):send(null,x,x===400?1200:x)
      }
      m=p.match(/^\/api\/lessons\/course\/(7|8)$/)
      if(m){if(m[1]==='7')l++;return s.lesson503?send(null,503):send([{id:11,title:'Fixture lesson'}])}
      let id = (p.match(/^\/api\/(?:lessons|students)\/courses?\/(7|8)\//)||[])[1]
      if(p==='/api/files/related')id=url.searchParams.get('relatedId')
      if(p==='/api/students/assignments')id=url.searchParams.get('courseId')
      if(id==='7')fan.push(p)
      if(p.endsWith('/student-progress'))return send([{lessonId:11,progress:100}])
      if(p.endsWith('/progress'))return send({progress:70})
      if(p.endsWith('/participants'))return send({teachers:[],classmates:[]})
      if(p==='/api/files/related')return send([{id:12,originalName:'fixture-notes.pdf'}])
      if(p==='/api/students/assignments')return send({items:[],total:0})
      if(p==='/api/users/profile')return send({id:71,username:'Fixture',role:'STUDENT'})
      return send(p.endsWith('count')?0:[])
    })
    await page.goto(origin+'/student/courses/7',{waitUntil:'domcontentloaded'})
    const retry=page.getByRole('button',{name:/^(Retry|重试)$/i}), back=page.getByRole('button',{name:/^(Back to Courses|返回课程列表)$/i})
    const missing=page.getByRole('heading',{name:/^(Course Not Found|课程不存在)$/i})
    const detailFan=['/api/files/related','/api/lessons/course/7/student-progress','/api/students/assignments','/api/students/courses/7/participants','/api/students/courses/7/progress']
    for(let i=0;i<s.seq.length;i++){
      const x=s.seq[i]
      if(x===200){
        await page.getByText('Recovered course',{exact:true}).first().waitFor()
        await page.getByText('fixture-notes.pdf',{exact:true}).first().waitFor()
        if(!s.lesson503)await page.getByText('Fixture lesson',{exact:true}).first().waitFor()
        assert.deepEqual(fan.slice().sort(),detailFan);break
      }
      if(x==='gate'){
        await Promise.race([gateSeen,new Promise((_,rej)=>setTimeout(()=>rej(Error('missing held request')),9000).unref())])
        await page.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/student/courses/8'))
        await page.getByText('Other course',{exact:true}).first().waitFor()
        const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/courses/7')
        release();await (await response).finished()
        await page.waitForFunction(()=>document.querySelector('main')?.textContent.includes('Other course'),null,{timeout:4000})
        assert.equal(await page.getByText('Obsolete course',{exact:true}).count(),0);assert.deepEqual(fan,[]);break
      }
      if(!fixed || !s.retry || x===400){
        await missing.waitFor();await back.waitFor();assert.equal(await retry.count(),0)
        assert.equal(d,i+1);assert.equal(l,i+1);assert.deepEqual(fan,[]);break
      }
      await retry.waitFor()
      await page.getByRole('heading',{name:/^(Could not load this course\.|暂时无法加载这门课程。)$/}).waitFor()
      assert.equal(await missing.count(),0);assert.equal(d,i+1);assert.equal(l,i+1);assert.deepEqual(fan,[])
      // Two activations in the same render tick must issue only one new pair.
      await retry.evaluate(el=>{el.click();el.click()})
    }
    const attempts=fixed?s.seq.length:1
    assert.equal(d,attempts);assert.equal(l,attempts)
    assert.equal(new URL(page.url()).pathname,'/student/courses/'+(s.leave&&fixed?'8':'7'))
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
    console.log(JSON.stringify({mode,name:s.n,detail:d,lessons:l,secondary:fan.length,writes:0,pageErrors:0}))
  }catch(e){console.error(s.n,{d,l,fan,errors},(await page.locator('body').innerText()).slice(0,1200));throw e}
  finally{release?.();await page.close()}
}
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']})
 try{for(const s of (flag ? cases.slice(0,1) : cases))await run(b,s)}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
