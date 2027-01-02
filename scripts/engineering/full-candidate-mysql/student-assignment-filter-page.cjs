// Read-only student assignments: node student-assignment-filter-page.cjs DIST before|after [--smoke] [--badge-baseline|--reuse-badges [--visible-badges]]
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), before = process.argv[3] === 'before'
assert(['before','after'].includes(process.argv[3]))
const badgeMode = process.argv.includes('--reuse-badges') ? 'reuse' : process.argv.includes('--badge-baseline') ? 'baseline' : ''
// The newer scheduler filters hidden future assignments before querying their badges.
const visibleBadges = process.argv.includes('--visible-badges')
assert(!visibleBadges || badgeMode==='reuse', '--visible-badges requires --reuse-badges')
const origin = 'http://127.0.0.1:39887'
const data = Array.from({length:25},(_,i)=>({id:i+1,courseId:i<12?101:102,
  title:(i===0?'Needle':'Lecture')+' '+String(i+1).padStart(2,'0'),status:i<11?'published':'closed',courseTitle:i<12?'Class A':'Class B'}))
async function main(){
  const exe = process.env.CHROMIUM_EXECUTABLE
  const bin = !exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser = await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  try {
    const cases = process.argv.includes('--smoke')?['course','search']:['course','search','status','pending','size','deep','stale','first','retry']
    if (badgeMode) cases.push('badge-reload')
    for(const mode of cases) {
      const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:800}})
      page.setDefaultTimeout(25000)
      const reads=[], errors=[], writes=[], badges=[]
      let release,seen,retried=false
      const gate=new Promise(r=>release=r), held=new Promise(r=>seen=r)
      try{
        await page.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.EventSource=class{addEventListener(){}close(){}}})
        page.on('pageerror',e=>errors.push(e.message))
        await page.routeWebSocket('**/*',ws=>ws.close())
        await page.route('**/*', async route=>{
          const req=route.request(),u=new URL(req.url()),p=u.pathname
          if(u.origin!==origin)return route.abort()
          if(req.method()!=='GET'){writes.push(p);return route.abort()}
          if(!p.startsWith('/api/')){
            const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html')
            return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
          }
          const ok=data=>route.fulfill({json:{code:200,data}})
          if(p==='/api/users/profile')return ok({id:'12',username:'FixtureStudent',role:'STUDENT'})
          if(p==='/api/students/my-courses/paged')return ok({items:[{id:101,title:'Class A'},{id:102,title:'Class B'}],total:2})
          if(p==='/api/students/assignments'){
            const params=Object.fromEntries(u.searchParams);reads.push(params)
            if(mode==='stale' && params.page==='2' && !params.q){seen();await gate}
            if(mode==='retry'&&params.q &&!retried){retried=true;return route.fulfill({status:503,json:{message:'Fixture retry'}})}
            let rows=data.filter(row=>(!params.courseId||row.courseId===Number(params.courseId))&&(!params.status||row.status===params.status)&&(!params.q||row.title.includes(params.q))&&(params.onlyPending!=='true'||row.id===1))
            if (mode==='badge-reload' && reads.length===1) rows=rows.map(row=>row.id===10?{...row,status:'scheduled',publishAt:'2100-01-01T00:00:00Z'}:row)
            const totalPages=Math.ceil(rows.length/Number(params.size))
            // PageHelper reasonable=true returns last page when requested page is beyond the end.
            const n=Math.max(1,Math.min(Number(params.page),totalPages)), start=(n-1)*Number(params.size)
            return ok({page:n,size:Number(params.size),total:rows.length,totalPages,items:rows.slice(start,start+Number(params.size))})
          }
          const badge=p.match(/^\/api\/assignments\/(\d+)\/submission$/)
          if(badge){
            const id=Number(badge[1])
            badges.push(id)
            if(mode==='badge-reload'){
              if(reads.length===1 && ((id===3 && badges.filter(x=>x===3).length===1)||id===4||id===10)){
                return route.fulfill({status:503,json:{message:'fixture temporary badge error'}})
              }
              if(id===1)return ok({status:reads.length===1?'submitted':'graded',content:'fixture'})
              if(id===3)return ok({status:'graded',content:'fixture'})
            }
            return ok(null)
          }
          return ok(/unread.*count/i.test(p)?0:[])
        })
        const root=page.locator('main.flex-1'), spinner=root.locator('[role=status] .loading-spinner'), current=root.locator('.pg-current')
        const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
        const wait=async(text,total,n)=>{await root.getByText(text,{exact:true}).waitFor();await root.getByText('共 '+total+' 条',{exact:true}).waitFor();await spinner.waitFor({state:'hidden'});await frames();assert.equal(await current.innerText(),String(n))}
        const select=async(label,option)=>{await root.getByRole('button',{name:label,exact:true}).click();await page.locator('.ui-popover-menu').getByText(option,{exact:true}).click()}
        const search=()=>root.locator('input.search-field').fill('Needle')
        const next=()=>root.locator('.pg-btn').nth(2).click()
        const params=(page,size,other={})=>({page:String(page),size:String(size),includeHistory:'true',excludeCourseBound:'true',onlyPending:'false',...other})
        const isDeep=mode==='deep'
        await page.goto(origin+'/student/assignments'+(isDeep?'?courseId=101':''),{waitUntil:'domcontentloaded'})
        await wait('Needle 01',isDeep?12:25,1)
        if(badgeMode && mode!=='badge-reload'){
          const n=badgeMode==='reuse'?1:2
          assert.deepEqual([...badges].sort((a,b)=>a-b),Array.from({length:10},(_,i)=>Array(n).fill(i+1)).flat())
        }
        const expected=[params(1,10,isDeep?{courseId:'101'}:{})]
        if(mode==='badge-reload'){
          const card=id=>root.locator('div.relative').filter({has:page.getByText(data[id-1].title,{exact:true})}).last()
          const action=async(id,label)=>card(id).getByRole('button',{name:label,exact:true}).waitFor()
          await action(1,'查看'); await action(2,'提交'); await action(3,'查看评分'); await action(4,'提交')
          assert.equal(await root.getByText('Lecture 10',{exact:true}).count(),0)
          const readsById=Array.from({length:10},(_,i)=>badges.filter(id=>id===i+1).length)
          assert.deepEqual(readsById,badgeMode==='reuse'?[1,1,2,2,1,1,1,1,1,visibleBadges?0:1]:[2,2,2,2,2,2,2,2,2,1])
          const start=badges.length
          await search(); await wait('Needle 01',1,1); await action(1,'查看评分')
          assert.deepEqual(badges.slice(start),badgeMode==='reuse'?[1]:[1,1])
          expected.push(params(1,10,{q:'Needle'}))
          console.log('PASS badge first attempts/retries per ID and fresh lookup',JSON.stringify(readsById),badges.length-start)
        }
        else if(isDeep){await root.getByRole('button',{name:'Class A',exact:true}).waitFor()}
        else{
          let size=10
          if(mode==='size'){
            await select('10','20');size=20;await root.getByText('Lecture 20',{exact:true}).waitFor();expected.push(params(1,size))
          }
          if(mode!=='first'){
            await next();expected.push(params(2,size))
            if(mode==='stale')await held
            else await wait('Lecture '+(size+1),25,2)
          }
          const n=(before && !['first','pending'].includes(mode))?2:1
          let filters,total,first
          if(mode==='course'){
            await select('全部课程','Class A');filters={courseId:'101'};total=12;first=n===1?'Needle 01':'Lecture 11'
          }else if(mode==='status'){
            await select('全部','待提交');filters={status:'published'};total=11;first=n===1?'Needle 01':'Lecture 11'
          }else if(mode==='pending'){
            await root.locator('.ui-filter-bar button[aria-pressed]').click();filters={onlyPending:'true'};total=1;first='Needle 01'
          }else{
            await search();filters={q:'Needle'};total=1;first='Needle 01'
          }
          expected.push(params(n,size,filters))
          if(mode==='retry'){await root.locator('[role=alert] button').click();expected.push(params(n,size,filters))}
          await wait(first,total,n)
          if(mode==='stale'){
            const done=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/students/assignments' && !new URL(r.url()).searchParams.has('q'))
            release();await (await done).finished();await frames();await wait(first,total,n)
          }
          if(mode==='course'||mode==='status'){
            await root.locator('.pg-btn').nth(n===1?2:1).click()
            const other=3-n
            expected.push(params(other,size,filters))
            await wait(other===1?'Needle 01':'Lecture 11',total,other)
          }
          if(total===1)assert.equal(await current.locator('..').locator('span').last().innerText(),'1')
        }
        assert.deepEqual(reads,expected);assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
        console.log('PASS',mode,JSON.stringify(reads.map(x=>({p:x.page,s:x.size,c:x.courseId,q:x.q,st:x.status,only:x.onlyPending}))))
      }finally{release();await page.close()}
    }
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
