// Verify detail publication and child reads through the compiled, role-specific community routes.
const assert = require('node:assert/strict'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [distArg, mode] = process.argv.slice(2), after = mode === 'after'
assert(['before','after'].includes(mode))
const dist = path.resolve(distArg), origin = 'http://127.0.0.1:39897'
const areas = {TEACHER:'/teacher/community', STUDENT:'/student/community', ADMIN:'/admin/moderation/center'}
const cards = [71,72].map(id=>({id,title:'Listed '+id,authorId:19,category:'学习讨论'}))
const detail = (id, title) => ({id,title,content:'Body '+title,authorNickname:'Fixture author',likesCount:4,category:'学习讨论',authorId:19})
const json = data => ({json:{code:200,data}})
const until = async (fn,msg) => { const end=Date.now()+12000; while(!await fn()){assert(Date.now()<end,msg);await new Promise(r=>setTimeout(r,20))} }
async function run(b,role,scenario) {
  const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce'}), main=p.locator('main'), area=areas[role]
  p.setDefaultTimeout(12000)
  const held=[],details=[],comments=[],files=[],likes=[],errors=[],outside=[]
  const heading=name=>main.getByRole('heading',{name,exact:true}).first()
  const frames=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const enter=async id=>{await heading('Listed '+id).click();await until(()=>details.length && details.at(-1)===id && held.length,'detail request')}
  const leave=async()=>{await p.goBack({waitUntil:'commit'});await p.waitForURL(origin+area);await heading('Listed 71').waitFor()}
  const reply=async(index, data)=>{
    await until(()=>held[index],'missing request: '+index)
    const req=held[index], received=p.waitForResponse(r=>r.request()===req.request())
    await req.fulfill(data);await(await received).finished();await frames()
  }
  try {
    await p.addInitScript(()=>{localStorage.setItem('token','fixture');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){} close(){}}})
    p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',r=>r.close())
    await p.route('**/*',async r=>{
      const u=new URL(r.request().url()),k=u.pathname,method=r.request().method()
      if(u.origin===origin && method==='POST' && k==='/api/community/posts/72/like' && scenario==='like'){
        likes.push(72);return r.fulfill(json({liked:true}))
      }
      if(method!=='GET'||u.origin!==origin){outside.push([method,k]);return r.abort()}
      if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));return r.fulfill({path:f})}
      if(k==='/api/users/profile')return r.fulfill(json({id:7,username:'Fixture',role}))
      if(k==='/api/community/posts')return r.fulfill(json({items:cards,total:2}))
      const m=k.match(/^\/api\/community\/posts\/(71|72)(\/comments)?$/)
      if(m){
        const id=Number(m[1])
        if(!m[2]){details.push(id);held.push(r);return}
        comments.push(id);return r.fulfill(json({items:[],total:0}))
      }
      if(k==='/api/files/related'){assert.equal(u.searchParams.get('purpose'),'community_post');files.push(Number(u.searchParams.get('relatedId')));return r.fulfill(json([]))}
      return r.fulfill(json(k.endsWith('/stats')?{}:/unread.*count/.test(k)?0:[]))
    })
    await p.goto(origin+area,{waitUntil:'domcontentloaded'})
    if(['404','503','mismatch','missing','null'].includes(scenario)){
      // getPostDetail returns success(null) for a missing row; non_null serialization omits data.
      const shaped = {mismatch:json(detail(72,'Wrong detail')), missing:{json:{code:200,message:'Success'}}, null:json(null)}
      await enter(71);await reply(0,shaped[scenario] || {status:Number(scenario),json:{message:'Fixture missing detail'}})
      if(process.argv.includes('--recovery') && ['503','mismatch'].includes(scenario)) {
        await main.getByRole('status').filter({hasText:'Could not load this post.'}).waitFor()
        await main.getByRole('button',{name:'Retry',exact:true}).waitFor()
      } else if(after || !['mismatch','missing'].includes(scenario))await main.getByText('Post not found.',{exact:true}).waitFor()
      else if(scenario==='missing')await main.getByRole('button',{name:'Back to Community',exact:true}).waitFor()
      else await heading('Wrong detail').waitFor()
      const expectedFiles=!after&&scenario==='mismatch'?[72]:!after&&scenario==='missing'?[71]:[]
      if(!after)await until(()=>comments.length===1 && files.length===expectedFiles.length,'baseline child reads')
      assert.deepEqual(comments,after?[]:[71]);assert.deepEqual(files,expectedFiles)
      assert.deepEqual(details,[71])
    } else if(scenario==='like'){
      await enter(72);await reply(0,json(detail(72,'New detail')));await heading('New detail').waitFor()
      await main.getByText('Fixture author',{exact:true}).waitFor()
      await main.getByRole('button',{name:'4',exact:true}).click();await main.getByRole('button',{name:'5',exact:true}).waitFor()
      assert.deepEqual(details,[72]);assert.deepEqual(likes,[72]);assert.deepEqual(files,[72]);assert.deepEqual(comments,[72])
    } else {
      await enter(71);await leave()
      if(scenario==='leave'){
        await reply(0,json(detail(71,'Old detail')))
        await heading('Listed 71').waitFor();assert.deepEqual(details,[71]);assert.deepEqual(comments,[]);assert.deepEqual(files,[])
        // Observe whether an obsolete result leaked into the next loading screen.
        await enter(72);await until(()=>held.length===2,'next held read')
        if(after){await main.getByText('Loading...',{exact:true}).waitFor();assert.equal(await heading('Old detail').count(),0)}
        else await heading('Old detail').waitFor()
        await reply(1,json(detail(72,'New detail')));await heading('New detail').waitFor()
        assert.deepEqual(comments,[72]);assert.deepEqual(files,[72])
      } else {
        const next=scenario==='same'?71:72
        await enter(next);await until(()=>held.length===2,'new visit did not read')
        if(scenario==='late-error'){
          await reply(0,{status:503,json:{message:'Obsolete fixture error'}})
          if(after){await main.getByText('Loading...',{exact:true}).waitFor();assert.equal(await p.getByText('Obsolete fixture error',{exact:true}).count(),0)}
          else await p.getByText('Obsolete fixture error',{exact:true}).first().waitFor()
          await reply(1,json(detail(next,'New detail')))
        } else {
          await reply(1,json(detail(next,'New detail')));await heading('New detail').waitFor()
          await reply(0,json(detail(71,'Old detail')))
        }
        await heading(!after && scenario!=='late-error'?'Old detail':'New detail').waitFor()
        assert.deepEqual(details,[71,next]);assert.deepEqual(comments,[next]);assert.deepEqual(files,[next])
      }
    }
    assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);assert.deepEqual(likes,scenario==='like'?[72]:[])
    console.log('PASS post detail visit',mode,role,scenario,JSON.stringify({details,comments,files,likes}))
  } catch(e){console.error({mode,role,scenario,details,comments,files,errors,outside,text:(await main.innerText().catch(()=>'')).slice(0,1100)});throw e}
  finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try{for(const role of Object.keys(areas))await run(b,role,'switch')
    for(const s of ['same','leave','late-error','404','503','mismatch','missing','null','like'])await run(b,'TEACHER',s)
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
