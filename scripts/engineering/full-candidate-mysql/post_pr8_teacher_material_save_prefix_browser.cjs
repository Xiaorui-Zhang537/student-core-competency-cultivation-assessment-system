// Compiled Vue app, ordinary teacher chip removal. Every network request is intercepted locally.
const A=require('node:assert/strict'),P=require('node:path'),fs=require('node:fs')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const dist=P.resolve(process.argv[2]),mode=process.argv[3],origin='http://127.0.0.1:39718';A(['before','after'].includes(mode))
const frame=pg=>pg.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
const wait=async(f,why)=>{let until=Date.now()+17000;while(!await f()){A(Date.now()<until,why);await new Promise(r=>setTimeout(r,10))}}
async function run(br,selected,extra,kind){
 const n=selected.length
 const pg=await br.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1400,height:1000}})
 const bound=[...selected,extra],library=Array.from({length:201},(_,i)=>({id:(i+1)%2===0?String(i+1):i+1,originalName:'Library '+(i+1),_countFile:true}))
 const title='Lesson Fixture',log=[],errors=[],violations=[];let put,gets=0,submitted=false,settled=0;
 const labels=xs=>xs.map(x=>x<=201?'Library '+x:String(x));let wanted=selected
 try{
  pg.setDefaultTimeout(15000)
  await pg.addInitScript(()=>{
   localStorage.setItem('locale','en-US');localStorage.setItem('token','synthetic');window.EventSource=class{addEventListener(){}close(){}}
   window.libraryIDReads=0;window.indexWrites=0;window.indexMaps=new Set()
   const orig=Map.prototype.set;Map.prototype.set=function(k,v){
    if(typeof k==='string'&&Number(k)>=1&&Number(k)<=201&&
       ((typeof v==='number'&&v===Number(k)-1)||(v&&typeof v==='object'&&v._countFile===true))){
      window.indexWrites++;window.indexMaps.add(this)
    }
    return orig.call(this,k,v)
   };const parse=JSON.parse
   JSON.parse=function(...args){const result=parse.apply(this,args);if(Array.isArray(result?.data))for(const f of result.data)if(f?._countFile){let v=f.id;Object.defineProperty(f,'id',{configurable:true,enumerable:true,get(){window.libraryIDReads++;return v}})}return result}
  })
  pg.on('pageerror',e=>errors.push(e.message));await pg.routeWebSocket('**/*',s=>s.close())
  await pg.route('**/*',async r=>{
   const q=r.request(),u=new URL(q.url()),k=u.pathname,m=q.method();
   if(u.origin!==origin){violations.push('origin '+u.origin);return r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}}),fail=()=>r.fulfill({status:503,json:{message:'Synthetic unavailable'}})
   if(m!=='GET'){if(m==='PUT'&&k==='/api/lessons/70100/content'){A.deepEqual(q.postDataJSON(),{materialFileIds:wanted});log.push('PUT');submitted=true;put=r;return}
    violations.push(m+' '+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=P.resolve(dist,P.extname(k)?'.'+k:'index.html');A(f.startsWith(dist+P.sep));return fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   if(k==='/api/users/profile')return ok({id:19,role:'TEACHER',username:'Fixture'})
   if(k==='/api/courses/701')return ok({id:701,title:'Course',teacherId:19})
   if(k==='/api/files/related'){A.equal(u.searchParams.get('relatedId'),'701');const purpose=u.searchParams.get('purpose');A(['course_material','course_video'].includes(purpose));return ok(purpose==='course_material'?library:[])}
   if(k==='/api/lessons/course/701')return ok([{id:70100,courseId:701,title}])
   if(k==='/api/lessons/70100/materials'){
    if(!submitted)return ok(bound.map(id=>({id,originalName:'Lesson '+id})))
    ++gets;log.push('GET');let promise
    if(kind==='read-failure')promise=fail()
    else if(kind==='partial'&&gets<3)promise=ok(selected.slice(0,-1).map(id=>({id,originalName:'Server '+id})))
    else if(kind==='partial')promise=ok([{id:7,originalName:'Extra'},...selected.slice(0,-1).reverse().map(id=>({id,originalName:'Server '+id}))])
    else promise=ok([...wanted].reverse().map(id=>({id,originalName:'Server '+id})))
    await promise;settled++;return
   }
   if(k==='/api/assignments')return ok({items:[],total:0})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  await pg.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'})
  const row=pg.locator('main [draggable=true]').filter({has:pg.getByText(title,{exact:true})}),chips=row.locator('.ui-chip')
  const names=()=>chips.allTextContents().then(a=>a.map(s=>s.trim()))
  await wait(async()=>JSON.stringify(await names())===JSON.stringify(labels(bound)),'initial bindings')
  await frame(pg);const stats=()=>pg.evaluate(()=>[window.libraryIDReads,window.indexWrites,window.indexMaps.size])
  const reset=()=>pg.evaluate(()=>{window.libraryIDReads=window.indexWrites=0;window.indexMaps.clear()})
  const initial=await stats();A.deepEqual(initial.slice(1),[0,0]);await reset()
  async function edit(current,prior,expect,warm){
   wanted=current;put=undefined
   await chips.last().click();await wait(()=>!!put,'held PUT');await frame(pg)
   const observed=await stats(),single=current.length===1
   const visits=single?0:mode==='before'?201:Math.min(201,Math.max(...current))
   A.deepEqual(observed,[single?Math.min(201,current[0]):warm||mode==='after'?0:201,warm?0:visits,warm||single?0:1])
   A.deepEqual(await names(),labels(current))
   await put.fulfill({json:{code:200,data:{}}});await wait(()=>settled===prior+1,'confirmed GET')
   await wait(async()=>JSON.stringify(await names())===JSON.stringify(labels(expect)),'final ordering');await frame(pg)
   console.log('PASS compiled',mode,kind,warm?'warm':'cold',current,'file ID reads/index insertions/mutated maps',observed,'no-save ready mount',initial)
  }
  const canonical=[...selected].reverse()
  await edit(selected,0,canonical,false)
  if(selected.length>=3){const next=canonical.slice(0,-1);await reset();await edit(next,1,[...next].reverse(),true)}
  A.deepEqual(log,selected.length>=3?['PUT','GET','PUT','GET']:['PUT','GET']);A.deepEqual(errors,[]);A.deepEqual(violations,[])
 }catch(e){console.error('FAIL',mode,n,kind,log,errors,violations);throw e}finally{await pg.close()}
}
;(async()=>{const br=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{for(const [kind,selected,extra] of [['single',[1],2],['head2',[1,2],3],['head8',[1,3,5,8],9],['middle',[86,97,101],102],['tail',[197,199,201],200],['absent',[1,999,2],3]])await run(br,selected,extra,kind)}finally{await br.close()}})().catch(e=>{console.error(e);process.exitCode=1})
