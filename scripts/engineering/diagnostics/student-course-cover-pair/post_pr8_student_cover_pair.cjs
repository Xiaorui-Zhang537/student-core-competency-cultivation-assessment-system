// Actual compiled student route and browser events; GET-only synthetic responses. No service or real identities.
const A=require('node:assert/strict'), path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [folder,mode,...selected]=process.argv.slice(2), dist=path.resolve(folder)
A(['before','after'].includes(mode));const fixed=mode==='after',origin='http://127.0.0.1:39877'
const cases=['shared','fallback','overlap','replace','rotate','hard-fail','distinct','unmount']
const row=(n,file)=>({id:n,title:'Fixture '+n,coverImage:file,teacherName:'Fixture',progress:20})
async function test(b,name){
  const ctx=await b.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:1000}}), p=await ctx.newPage()
  p.setDefaultTimeout(12000); const pages=[], requests=[], errors=[], n=fixed?1:2
  let release,at=1,returned=false;const held=new Promise(r=>{release=r})
  const hasPages=['overlap','replace','rotate','hard-fail'].includes(name)
  const pack=(items,page,size,total)=>({items,page,size,total,totalPages:Math.ceil(total/size)})
  const rows=(pg)=>pg===1?Array.from({length:12},(_,i)=>row(i+1,['shared','fallback'].includes(name)?'common':name==='distinct'?['file-a','file-b',origin+'/direct.svg'][i]||'':i<2?'common':''))
    :name==='overlap'?[row(2,'common'),row(13,'common')]:name==='rotate'?[row(13,'common'),row(14,'common')]:name==='hard-fail'?[row(13,'common'),row(14,'')]:[row(13,''),row(14,'')]
  const count=(id,variant)=>requests.filter(x=>x===id+'/'+variant).length
  const tick=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const ready=(id,w)=>p.waitForFunction(([id,w])=>[...document.images].some(x=>x.alt==='Fixture '+id&&x.complete&&x.naturalWidth===w),[id,w])
  const stats=()=>p.evaluate(()=>({made:F.made.size,revoked:F.revoked.size,live:[...F.made].filter(x=>!F.revoked.has(x)).length,aborted:F.aborted}))
  async function page(pg){await p.getByRole('button',{name:pg===2?'Next page':'Previous page',exact:true}).click();await p.getByText('Page '+pg+' of 2',{exact:true}).waitFor();await tick()}
  function image(rt,w){return rt.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="12"><rect width="100%" height="100%" fill="blue"/></svg>'})}
  async function finish(){await p.getByRole('button',{name:'Dashboard',exact:true}).first().click();await p.waitForURL('**/student/dashboard');await tick()}
  try {
    await p.addInitScript(()=>{
      localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture-A')
      window.EventSource=class{close(){} addEventListener(){}}
      const f=window.F={made:new Set(),revoked:new Set(),aborted:0,starts:0,done:0}
      const make=URL.createObjectURL.bind(URL),drop=URL.revokeObjectURL.bind(URL)
      URL.createObjectURL=b=>{const u=make(b);if(b instanceof Blob && b.type.startsWith('image/'))f.made.add(u);return u}
      URL.revokeObjectURL=u=>{if(f.made.has(u))f.revoked.add(u);return drop(u)}
      const open=XMLHttpRequest.prototype.open
      XMLHttpRequest.prototype.open=function(m,url,...args){if(new URL(url,location.href).pathname.startsWith('/api/files/')){
        f.starts++;this.addEventListener('loadend',()=>f.done++,{once:true});this.addEventListener('abort',()=>f.aborted++,{once:true})
      }return open.call(this,m,url,...args)}
    })
    p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',w=>w.close())
    await p.route('**/*',async rt=>{
      const req=rt.request(),u=new URL(req.url()),k=u.pathname
      if(u.origin!==origin||req.method()!=='GET'){errors.push(req.method()+' '+u.origin+k);return rt.abort()}
      if(k==='/direct.svg')return image(rt,18)
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?rt.fulfill({path:f}):rt.abort()}
      const ok=data=>rt.fulfill({json:{code:200,data}})
      if(k==='/api/users/profile')return ok({id:'42',role:'STUDENT',username:'Fixture'})
      if(k==='/api/students/my-courses/paged'&&u.searchParams.get('size')==='12'){
        at=Number(u.searchParams.get('page'));A(!u.searchParams.has('q'));if(at===1&&pages.length)returned=true
        pages.push(at);return ok(pack(rows(at),at,12,hasPages?14:12))
      }
      if(k==='/api/courses')return ok(pack([],1,20,0))
      if(k==='/api/students/dashboard')return ok({stats:{activeCourses:1},recentCourses:[{id:30,title:'Dashboard fixture'}],pendingAssignments:[]})
      const match=k.match(/^\/api\/files\/([^/]+)\/(preview|download)$/)
      if(match){
        const [,id,op]=match,first=at===1&&!returned,newSession=name==='rotate'&&at===2
        A.equal(req.headers().authorization,newSession?'Bearer fixture-B':'Bearer fixture-A');A.equal(u.search,'')
        requests.push(id+'/'+op)
        if(first&&['shared','fallback','overlap','replace','rotate','unmount'].includes(name)&&op==='preview')await held
        if((name==='fallback'&&op==='preview')||(name==='hard-fail'&&first)||(['replace','rotate','unmount'].includes(name)&&first))return rt.fulfill({status:415,body:''})
        return image(rt,id==='file-a'?19:id==='file-b'?21:newSession?41:33)
      }
      return ok(/unread.*count/i.test(k)?0:[])
    })
    await p.goto(origin+'/student/courses',{waitUntil:'domcontentloaded'});await p.getByRole('heading',{name:'Fixture 1',exact:true}).waitFor();await tick()
    if(['shared','fallback'].includes(name)){
      const many=fixed?1:12;await p.waitForFunction(x=>F.starts===x,many);release();for(let i=1;i<=12;i++)await ready(i,33)
      A.equal(count('common','preview'),many);A.equal(count('common','download'),name==='fallback'?12:0)
      A.equal(new Set(await p.locator('img[alt^="Fixture "]').evaluateAll(xs=>xs.map(x=>x.src))).size,12)
      A.deepEqual(await stats(),{made:12,revoked:0,live:12,aborted:0})
      const filter=p.getByRole('main').getByRole('textbox');await filter.fill('Fixture 12')
      await p.getByRole('heading',{name:'Fixture 1',exact:true}).waitFor({state:'hidden'});await filter.fill('');await ready(1,33)
      A.equal(count('common','preview'),many);A.equal(count('common','download'),name==='fallback'?12:0)
    }else if(name==='distinct'){
      await ready(1,19);await ready(2,21);await ready(3,18);A.deepEqual(requests.sort(),['file-a/preview','file-b/preview'])
      A.deepEqual(await stats(),{made:2,revoked:0,live:2,aborted:0})
    }else if(name==='hard-fail'){
      await p.waitForFunction(x=>F.done===x,n+2);A.equal(await p.locator('img[alt^="Fixture "]').count(),0)
      await page(2);await ready(13,33);A.equal(count('common','preview'),n+1);A.equal(count('common','download'),2)
    }else{
      await p.waitForFunction(x=>F.starts===x,n)
      if(name==='overlap'){
        await page(2);await ready(13,33);A.equal((await stats()).aborted,fixed?0:1)
        release();await ready(2,33);A.equal(await p.locator('img[alt="Fixture 1"]').count(),0)
        await page(1);await ready(1,33);await ready(2,33);A.equal(count('common','preview'),n+2)
        A.deepEqual(await stats(),{made:3,revoked:1,live:2,aborted:fixed?0:1})
      }else if(name==='replace'){
        await page(2);A.equal((await stats()).aborted,n);await page(1);await ready(1,33);await ready(2,33)
        const url=await p.locator('img[alt="Fixture 1"]').getAttribute('src');release();await tick()
        A.equal(await p.locator('img[alt="Fixture 1"]').getAttribute('src'),url);A.equal(count('common','preview'),n*2);A.equal(count('common','download'),0)
      }else if(name==='rotate'){
        await p.evaluate(()=>localStorage.setItem('token','fixture-B'));await page(2);await ready(13,41);await ready(14,41)
        A.equal((await stats()).aborted,n);release();await tick();A.equal(count('common','preview'),n*2);A.equal(count('common','download'),0)
      }
    }
    await finish();const end=await stats();A.equal(end.made,end.revoked);A.equal(end.live,0)
    if(name==='unmount'){A.equal(end.aborted,n);release();await tick();A.deepEqual(await stats(),end);A.equal(count('common','download'),0)}
    A.deepEqual(pages,['overlap','replace'].includes(name)?[1,2,1]:['hard-fail','rotate'].includes(name)?[1,2]:[1]);A.deepEqual(errors,[])
    console.log('PASS',mode,name,JSON.stringify(requests),JSON.stringify(end),JSON.stringify(pages))
  }finally{release();await ctx.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});try{for(const name of selected.length?selected:cases){A(cases.includes(name));await test(b,name)}}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})

