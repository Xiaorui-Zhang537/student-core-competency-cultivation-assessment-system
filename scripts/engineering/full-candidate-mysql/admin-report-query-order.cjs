// Synthetic read-only administrator report tab. node admin-report-query-order.cjs DIST before|after [--smoke] [--single-start]
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist=path.resolve(process.argv[2]), before=process.argv[3]==='before'
assert(['before','after'].includes(process.argv[3]))
const singleStart=process.argv.includes('--single-start'), starts=singleStart?1:2
assert(!(singleStart&&before),'Single-start applies only after the startup deduplication')
const origin='http://127.0.0.1:39631'
const gate=()=>{let open;return {wait:new Promise(r=>open=r),open:()=>open()}}
async function main(){
  const exe=process.env.CHROMIUM_EXECUTABLE
  const bin=!exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  try{
    const cases=process.argv.includes('--smoke')?['page-search']:['page-search','late-error','new-error','pending','aba','assignment-tail','same-scope']
    for(const mode of cases){
      const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
      p.setDefaultTimeout(10000)
      const old=gate(), cur=gate(), writes=[],errors=[],reads=[]
      let assignmentReads=0
      const frames=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      async function until(fn){for(let i=0;i<300;i++){if(await fn())return;await p.waitForTimeout(20)}throw Error(mode+' wait, reads '+JSON.stringify(reads))}
      try{
        await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
        if(singleStart&&mode==='same-scope')await p.addInitScript(()=>{
          // Gate just the search debounce to order two genuine UI actions deterministically.
          const set=window.setTimeout.bind(window), clear=window.clearTimeout.bind(window)
          let slot=null
          window.holdSearch=false
          window.setTimeout=(fn,ms,...args)=>{
            if(!window.holdSearch||ms!==350)return set(fn,ms,...args)
            slot=()=>fn(...args);return -1
          }
          window.clearTimeout=id=>{if(id===-1)slot=null;else clear(id)}
          window.fireSearch=()=>{const cb=slot;slot=null;if(cb)cb();return Boolean(cb)}
        })
        p.on('pageerror',e=>errors.push(e.message))
        await p.routeWebSocket('**/*',ws=>ws.close())
        await p.route('**/*',async r=>{
          const req=r.request(),u=new URL(req.url()),k=u.pathname
          if(req.method()!=='GET'){writes.push(k);return r.abort()}
          if(u.origin!==origin)return r.abort()
          if(!k.startsWith('/api/')){
            const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
            return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
          }
          const ok=data=>r.fulfill({json:{code:200,data}})
          if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
          if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Course'},activeEnrollments:0})
          if(k==='/api/assignments'){assignmentReads++;if(mode==='assignment-tail')await old.wait;return ok({items:[{id:1,title:'Assignment 1'}]})}
          if(k==='/api/admin/ability-reports'){
            const pg=+u.searchParams.get('page'), size=+u.searchParams.get('size'), q=u.searchParams.get('search')||'empty'
            if(size===1)return ok({items:[],total:25,totalPages:25})
            const key=q+':'+pg, n=reads.filter(k=>key===k).length+1
            reads.push(key)
            const firstOld=key==='A:1'&&n===1 || mode==='page-search'&&pg===2 || mode==='same-scope'&&q===(singleStart?'B':'empty')&&n===1
            if(firstOld)await old.wait
            if(mode==='pending'&&q==='B')await cur.wait
            if((firstOld&&['late-error','same-scope'].includes(mode))||(q==='B'&&mode==='new-error'))return r.fulfill({status:503,json:{message:q+' synthetic failure'}})
            const title=key+'-'+(key==='empty:1'?starts:n)
            return ok({items:[{id:101,title,studentId:1,assignmentId:1,createdAt:'2022-01-01'}],total:firstOld?777:25,totalPages:3})
          }
          return ok(/unread.*count/i.test(k)?0:[])
        })
        await p.goto(origin+'/admin/courses/51?tab=reports',{waitUntil:'domcontentloaded'})
        const root=p.locator('main'),search=root.getByPlaceholder('搜索学生姓名/学号',{exact:true})
        const row=t=>root.getByRole('cell').getByText(t,{exact:true})
        const refresh=root.getByRole('button',{name:'刷新',exact:true}).last()
        const alert=root.getByRole('alert')
        if(mode==='assignment-tail'){
          await until(()=>assignmentReads===starts)
          await search.fill('B');await row('B:1-1').waitFor()
          const responded=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments')
          old.open();await (await responded).finished();await frames()
          if(before)await until(()=>reads.length===3)
          assert.equal(reads.length,before?3:1)
        }else{
          await until(()=>reads.filter(x=>x==='empty:1').length===starts)
          await row('empty:1-'+starts).waitFor()
          if(mode==='same-scope'){
            if(singleStart){
              await p.evaluate(()=>{window.holdSearch=true})
              await search.fill('B');await refresh.click()
              await until(()=>reads.includes('B:1'))
              assert.equal(await p.evaluate(()=>window.fireSearch()),true)
              await row('B:1-2').waitFor()
            }
            old.open();await alert.waitFor()
            assert.deepEqual(reads,singleStart?['empty:1','B:1','B:1']:['empty:1','empty:1'])
          }else{
            if(mode==='page-search'){await root.locator('.pg-btn').nth(2).click();await until(()=>reads.includes('empty:2'))}
            else {await search.fill('A');await until(()=>reads.includes('A:1'))}
            await search.fill('B')
            await until(()=>reads.includes('B:1'))
            if(mode==='new-error')await alert.waitFor()
            else if(mode!=='pending')await row('B:1-1').waitFor()
            if(mode==='aba'){await search.fill('A');await row('A:1-2').waitFor()}
            const responded=p.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/api/admin/ability-reports' && (mode==='page-search'?u.searchParams.get('page')==='2':u.searchParams.get('search')==='A')})
            old.open();await (await responded).finished();await frames()
            if(mode==='late-error'){if(before)await alert.waitFor();else await row('B:1-1').waitFor()}
            else if(mode==='new-error'){await alert.waitFor(); assert.equal(await root.getByRole('table').count(),0);assert.equal((await root.getByText('777',{exact:true}).count())>0,before)}
            else if(mode==='pending'){
              if(before)await row('A:1-1').waitFor()
              assert.equal(await refresh.isDisabled(),!before)
              cur.open();await row('B:1-1').waitFor()
            }else{
              const want=before?(mode==='page-search'?'empty:2-1':'A:1-1'):(mode==='aba'?'A:1-2':'B:1-1')
              await row(want).waitFor()
            }
            assert.equal(reads.length,starts+(mode==='aba'?3:2))
          }
        }
        assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
        console.log('PASS',mode,JSON.stringify(reads))
      }finally{cur.open();old.open();await p.close()}
    }
  } finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
