// Intercepted teacher-owned fixtures; edit and cancel only, no submission or file operations.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), before = process.argv[3] === 'before'
assert(['before','after'].includes(process.argv[3]))
const origin = 'http://127.0.0.1:39181'
const course = { id:'51',teacherId:'12',title:'Fixture course' }
const assignments = ['101','102'].map((id,i)=>({ id,courseId:'51',title:i?'Work B':'Work A',status:'draft',dueDate:'2099-05-22 14:30:00' }))
async function main(){
  const exe=process.env.CHROMIUM_EXECUTABLE
  const bin=!exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  const modes=process.argv.includes('--smoke')?['ready-then-pending','late-A']:['ready-then-pending','late-A','late-503','A-reopened','current-empty','A-closed','creation']
  try{
    for(const mode of modes){
      const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1360,height:900}})
      page.setDefaultTimeout(15000)
      const ids=[],writes=[],errors=[],requests=new Map(),releases=new Map()
      const hold=i=>{let release;const promise=new Promise(r=>release=r);releases.set(i,{promise,release})}
      const until=async(fn,label)=>{for(let i=0;i<300;i++){if(await fn())return;await page.waitForTimeout(30)}throw Error(mode+' '+label)}
      const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      const release=async i=>{await until(()=>requests.has(i),'read start');const done=page.waitForResponse(r=>r.request()===requests.get(i));releases.get(i).release();await (await done).finished();await frames()}
      const form=page.locator('#assignmentForm'),rows=form.locator('li .text-sm.truncate')
      const names=(...values)=>until(async()=>JSON.stringify(await rows.allTextContents())===JSON.stringify(values),'attachment rows '+values.join(','))
      const edit=async(n,count)=>{await page.locator('main.flex-1').getByRole('button',{name:'编辑',exact:true}).nth(n).click();await form.waitFor();await until(()=>ids.length===count,'read count');assert.equal(await form.locator('#title').inputValue(),assignments[n].title)}
      const cancel=async()=>{await page.getByRole('button',{name:'取消',exact:true}).click();await form.waitFor({state:'detached'})}
      const a='A-first.pdf', b='B-current.pdf', anew='A-reopened.pdf'
      try{
        await page.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.fixtureRejections=[];window.addEventListener('unhandledrejection',e=>window.fixtureRejections.push([e.reason?.code,e.reason?.message]));window.EventSource=class{addEventListener(){} close(){}}})
        page.on('pageerror',e=>errors.push(e.message))
        await page.routeWebSocket('**/*',ws=>ws.close())
        await page.route('**/*',async route=>{
          const req=route.request(),u=new URL(req.url()),p=u.pathname
          if(req.method()!=='GET'){writes.push(req.method()+' '+p);return route.abort()}
          if(u.origin!==origin)return route.abort()
          if(!p.startsWith('/api/')){const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html');return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()}
          const ok=data=>route.fulfill({json:{code:200,data}})
          if(p==='/api/users/profile')return ok({id:'12',username:'Fixture Teacher',role:'TEACHER'})
          if(p==='/api/courses')return ok({items:[course],page:1,size:100,total:1,totalPages:1})
          if(p==='/api/courses/51')return ok(course)
          if(p==='/api/assignments')return ok({items:assignments,total:2,page:1,size:10,totalPages:1})
          if(p==='/api/files/related'){
            assert.equal(u.searchParams.get('purpose'),'assignment_attachment')
            const id=u.searchParams.get('relatedId'),n=ids.push(id)
            requests.set(n,req)
            if(releases.has(n))await releases.get(n).promise
            if(n===1 && mode==='late-503')return route.fulfill({status:503,json:{message:'Fixture old list unavailable'}})
            return ok(mode==='current-empty'&&n===2?[]:[{id:900+n,originalName:id==='102'?b:n===1?a:anew,fileSize:123}])
          }
          return ok(/unread.*count/i.test(p)?0:[])
        })
        if(['late-A','A-reopened','late-503','A-closed','creation'].includes(mode))hold(1)
        if(['ready-then-pending','late-503'].includes(mode))hold(2)
        await page.goto(origin+'/teacher/assignments',{waitUntil:'domcontentloaded'})
        await edit(0,1)
        if(!releases.has(1))await names(a)
        await cancel()
        if(mode==='creation'){
          await page.getByRole('button',{name:'创建作业',exact:true}).click()
          await form.waitFor();await release(1);await names();await cancel()
        }else if(mode==='A-closed'){
          await release(1);assert.equal(await form.count(),0)
          hold(2);await edit(1,2);await names(...before?[a]:[]);await release(2);await names(b)
        }else{
          await edit(mode==='A-reopened'?0:1,2)
          if(mode==='ready-then-pending'){await names(...before?[a]:[]);await release(2);await names(b)}
          if(mode==='late-A'||mode==='A-reopened'){
            const curr=mode==='A-reopened'?anew:b
            await names(curr);await release(1);await names(before?a:curr)
          }
          if(mode==='late-503'){await release(1);await names();await release(2);await names(b)}
          if(mode==='current-empty')await names()
        }
        assert.deepEqual(ids,mode==='creation'?['101']:['101',mode==='A-reopened'?'101':'102'])
        assert.deepEqual(writes,[])
        if(before && mode==='late-503'){
          assert.equal(errors.length,1)
          assert.deepEqual(await page.evaluate(()=>window.fixtureRejections),[[503,'Fixture old list unavailable']])
        }else{
          assert.deepEqual(errors,[])
          assert.deepEqual(await page.evaluate(()=>window.fixtureRejections),[])
        }
        console.log('PASS',mode,JSON.stringify({ids,names:await rows.allTextContents(),errors:errors.length}))
      }finally{for(const g of releases.values())g.release();await page.close()}
    }
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
