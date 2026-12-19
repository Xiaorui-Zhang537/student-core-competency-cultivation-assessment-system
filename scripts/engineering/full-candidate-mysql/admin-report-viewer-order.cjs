// Synthetic Chromium UI; real report-detail clicks and footer close, no backend writes.
// node admin-report-viewer-order.cjs DIST before|after [--smoke]
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const dist=path.resolve(process.argv[2]),before=process.argv[3]==='before'
assert(['before','after'].includes(process.argv[3]))
const origin='http://127.0.0.1:39631'
function gate(){let open;const wait=new Promise(r=>open=r);return {open,wait}}
async function run(){
  const exe=process.env.CHROMIUM_EXECUTABLE,bin=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  try{
    const cases=process.argv.includes('--smoke')?['late-success']:['late-success','late-error','reopen-A','close-A-open-B','close-A-open-B-error','closed','current-pending','current-error','ordinary']
    for(const mode of cases){
      const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});p.setDefaultTimeout(8000)
      const old=gate(),current=gate(),detailReads=[],writes=[],errors=[]
      try{
        await p.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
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
          if(k==='/api/assignments')return ok({items:[{id:1,title:'Fixture Assignment'}]})
          if(k==='/api/admin/ability-reports'){
            const items=[101,102].map(id=>({id,title:'List '+id,studentId:id,assignmentId:1,createdAt:'2022-01-01'}))
            return ok({items:u.searchParams.get('size')==='1'?[]:items,total:2,totalPages:1})
          }
          const m=k.match(/^\/api\/admin\/ability-reports\/(101|102)$/)
          if(m){
            const id=Number(m[1]),n=detailReads.filter(v=>v===id).length+1;detailReads.push(id)
            const first=id===101&&n===1&&mode!=='ordinary'
            if(first)await old.wait
            if(id===102&&mode==='current-pending')await current.wait
            if((first&&['late-error','close-A-open-B-error'].includes(mode))||(id===102&&mode==='current-error'))return r.fulfill({status:503,json:{message:'Synthetic detail read error'}})
            const tag=id+'/'+n;return ok({id,studentId:id,assignmentId:1,title:'Report '+tag,assignmentTitle:'Detail '+tag,rawJson:JSON.stringify({overall:{final_score:4,holistic_feedback:'Feedback '+tag}})})
          }
          return ok(/unread.*count/i.test(k)?0:[])
        })
        await p.goto(origin+'/admin/courses/51?tab=reports',{waitUntil:'domcontentloaded'})
        const shell=p.locator('.modal-shell').filter({has:p.locator('[data-export-root]')})
        const open=async id=>{
          const req=p.waitForRequest(r=>new URL(r.url()).pathname==='/api/admin/ability-reports/'+id)
          await p.getByRole('row').filter({hasText:'List '+id}).getByRole('button',{name:'在线查看',exact:true}).click()
          await req
        }
        const close=async()=>{await shell.getByRole('button',{name:'关闭',exact:true}).click();await shell.waitFor({state:'detached'})}
        const shown=async tag=>{
          await shell.getByRole('heading',{name:'Detail '+tag,exact:true}).waitFor()
          await shell.getByText('Feedback '+tag,{exact:false}).waitFor()
          assert.equal(await shell.getByRole('button',{name:'导出文本',exact:true}).isEnabled(),true)
        }
        const errorDetail=async()=>{await shell.getByRole('heading',{name:'查看详情',exact:true}).waitFor();assert.equal(await shell.getByRole('button',{name:'导出文本',exact:true}).isDisabled(),true)}
        const release=async(g,id)=>{
          const response=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/admin/ability-reports/'+id)
          g.open();await (await response).finished()
          await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
        }
        await open(101)
        if(mode==='ordinary'){await shown('101/1');await close()}
        else{
          assert.equal(await shell.count(),0)
          const closedA = mode.startsWith('close-A-open-B')
          if(closedA){await open(101);await shown('101/2');await close()}
          await open(102)
          if(mode==='current-error')await errorDetail()
          else if(mode!=='current-pending')await shown('102/1')
          if(['reopen-A','closed'].includes(mode))await close()
          if(mode==='reopen-A'){await open(101);await shown('101/2')}
          await release(old,101)
          if(mode==='closed')assert.equal(await shell.count(),0)
          else if(before){if(['late-error','close-A-open-B-error'].includes(mode))await errorDetail();else await shown('101/1')}
          else if(mode==='current-pending')assert.equal(await shell.count(),0)
          else if(mode==='current-error')await errorDetail()
          else await shown(mode==='reopen-A'?'101/2':'102/1')
          if(mode==='current-pending'){await release(current,102);await shown('102/1')}
          if(mode!=='closed')await close()
        }
        assert.deepEqual(detailReads,mode==='ordinary'?[101]:mode==='reopen-A'?[101,102,101]:mode.startsWith('close-A-open-B')?[101,101,102]:[101,102])
        assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
        console.log('PASS',mode,JSON.stringify(detailReads))
      }finally{current.open();old.open();await p.close()}
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
