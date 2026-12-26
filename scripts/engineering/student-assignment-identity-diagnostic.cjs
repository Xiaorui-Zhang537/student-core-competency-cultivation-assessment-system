// Usage: NODE_PATH=<playwright/chromium deps> node this.cjs <dist> before|after
// All navigation is through the fixture student's assignment list, detail buttons, and browser Back.
// No draft/save/submit action is triggered. Block external network and every non-GET API request.
const assert=require('node:assert/strict'),path=require('node:path'),{chromium}=require('playwright');
const dist=path.resolve(process.argv[2]), mode=process.argv[3], after=mode==='after';assert(['before','after'].includes(mode));
const host='http://127.0.0.1:39842',list='/student/assignments',ids={A:'701',B:'702'};
const full=(key)=>host+list+'/'+ids[key]+'/submit';
const tick=ms=>new Promise(r=>setTimeout(r,ms)),gate=()=>{let open;const promise=new Promise(r=>open=r);return {open,promise}};
const until=async(f,msg)=>{for(let i=0;i<700;i++){if(await f())return;await tick(25)}throw Error(msg)};
const data=(k,s={})=>({id:Number(ids[k]),title:s.title||'Detail '+k,courseId:Number(ids[k])+99,courseTitle:'Fixture course '+k,assignmentType:'normal',status:'published',dueDate:(s.expired??k==='A')?'2000-01-01T01:00:00Z':'2090-01-01T01:00:00Z',maxScore:100});
const row=k=>({...data(k),title:'List '+k}),draft=k=>'My draft for '+k;
async function run(browser,name,steps){
 const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1400,height:950},reducedMotion:'reduce'});page.setDefaultTimeout(18000);
 const root=page.locator('main.flex-1'),calls=[],errors=[],writes=[],aliases=[],holds=[];
 let packs={A:[],B:[]},ents={A:0,B:0},ctxCount=0;
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(host=>{if(location.origin===host){localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');
   localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none');
   window.fixtureNotices=[];new MutationObserver(()=>{for(const el of document.querySelectorAll('.toast-card p')){const msg=el.textContent;if(!window.fixtureNotices.includes(msg))window.fixtureNotices.push(msg)}}).observe(document,{childList:true,subtree:true,characterData:true});
   window.EventSource=class{addEventListener(){}close(){}}}},host);
 await page.routeWebSocket('**/*',s=>s.close());
 const spec=(key,opt={})=>{const res={...opt,key,started:gate(),release:gate(),done:gate()};if(!res.hold)res.release.open();holds.push(res);packs[key].push(res);return res};
 await page.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),p=u.pathname;if(u.origin!==host)return r.abort();
   if(!p.startsWith('/api/')){const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()}
   calls.push(p+u.search);const ok=data=>r.fulfill({json:{code:200,data}});
   if(req.method()!=='GET'){writes.push(req.method()+' '+p);return r.abort()}
   if(p==='/api/users/profile')return ok({id:'12',role:'STUDENT',username:'Fixture student'});
   if(p==='/api/students/assignments')return ok({items:[row('A'),row('B')],total:2});
   let m=/^\/api\/assignments\/(701|0*702)(\/submission)?$/.exec(p);
   if(m){const k=m[1]===ids.A?'A':'B';
     if(m[2])return ok({id:900+Number(m[1]),assignmentId:Number(m[1]),status:'DRAFT',content:draft(k),fileIds:[]});
     const s=packs[k][ents[k]++];assert(s,'unexpected detail GET for '+k);s.started.open();await s.release.promise;
     try{return s.fail?await r.fulfill({status:503,json:{message:'fixture '+k+' detail unavailable'}}):await ok(data(k,s))}finally{s.done.open()}
   }
   if(/^\/api\/(grades|submissions)\/\d+$/.test(p)){aliases.push(p);return ok(null)}
   if(p==='/api/files/related')return ok([]);
   if(p==='/api/ability/student/report/latest-by-context'){ctxCount++;return ok(null)}
   if(p.startsWith('/api/grades/student/'))return ok(null);
   return ok(/count/.test(p)?0:[]);
 });
 const open=async(k,o={})=>{const s=spec(k,o);await root.getByText('List '+k,{exact:true}).waitFor();
   await root.locator('[role=status] .loading-spinner').waitFor({state:'hidden'});
   await root.getByText('List '+k,{exact:true}).locator('xpath=../../..').getByRole('button').first().click();await s.started.promise;return s};
 const padded=async()=>{const s=spec('B');await page.goto(host+list+'/00702/submit',{waitUntil:'domcontentloaded'});await s.started.promise};
 const back=async()=>{await page.locator('.page-enter-active, .page-leave-active').first().waitFor({state:'hidden'});await page.goBack({waitUntil:'commit'});await page.waitForURL(host+list);await root.getByText('List B',{exact:true}).waitFor()};
 const settle=async()=>{await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await page.waitForTimeout(65)};
 const release=async(s)=>{s.release.open();await s.done.promise;await settle()};
 const show=async(title,disabled,own,expectedURL=full(own))=>{assert.equal(page.url(),expectedURL);await root.getByRole('heading',{level:1,name:title,exact:true}).waitFor();
   const t=root.locator('textarea');await until(async()=> (await t.inputValue())===draft(own),'draft not loaded for '+own);
   assert.equal(await t.isDisabled(),disabled);assert.equal(await root.getByRole('button',{name:'保存草稿',exact:true}).count(),disabled?0:1)};
 const noDetail=async()=>{assert.equal(await root.locator('textarea').count(),0);assert.equal(await root.getByRole('button',{name:'保存草稿',exact:true}).count(),0)};
 const complete=async(n)=>{await until(()=>ctxCount===n,'expected context read '+n+' got '+ctxCount);await settle()};
 const miss=async()=>{await page.waitForURL(host+list);await root.getByText('List B',{exact:true}).waitFor();await page.waitForFunction(()=>window.fixtureNotices.includes('作业不存在'))};
 const toast=k=>page.waitForFunction(k=>window.fixtureNotices.includes('fixture '+k+' detail unavailable'),k);
 const counts=()=>({...ents}),contexts=()=>calls.filter(x=>x.startsWith('/api/ability/student/report/latest-by-context')).map(x=>new URL(x,host).searchParams.get('assignmentId'));
 try{await page.goto(host+list,{waitUntil:'domcontentloaded'});await steps({open,padded,back,show,release,miss,toast,complete,settle,noDetail,root,page,counts,contexts});
   assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(aliases,[]);console.log('PASS',name,'detail GETs:',JSON.stringify(ents),'report assignment IDs:',JSON.stringify(contexts()))}
 catch(e){console.error('FAIL',name,page.url(),calls.slice(-22),errors,writes,(await root.innerText({timeout:500}).catch(()=>'' )).slice(0,550));throw e}
 finally{for(const h of holds)h.release.open();await page.close()}
}
(async()=>{
 const binary=(await import(require.resolve('@sparticuz/chromium'))).default;
 const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});console.log('Chromium',browser.version(),mode);
 const cases=[
 ['padded numeric legacy link reads the canonical detail without a redirect',async({padded,show,complete,counts,contexts})=>{await padded();await complete(1);await show('Detail B',false,'B',host+list+'/00702/submit');assert.deepEqual(counts(),{A:0,B:1});assert.deepEqual(contexts(),['702'])}],
 ['ordinary expired A and available B',async({open,complete,show,back,counts,contexts})=>{await open('A');await complete(1);await show('Detail A',true,'A');await back();await open('B');await complete(2);await show('Detail B',false,'B');assert.deepEqual(counts(),{A:1,B:1});assert.deepEqual(contexts(),['701','702'])}],
 ['late A 200 after B fully editable',async({open,back,complete,show,release,counts,contexts})=>{const a=await open('A',{hold:true});await back();await open('B');await complete(1);await show('Detail B',false,'B');await release(a);await show(after?'Detail B':'Detail A',!after,'B');assert.deepEqual(counts(),{A:1,B:1});assert.deepEqual(contexts(),['702'])}],
 ['late A 503 after B fully editable preserves existing error notice',async({open,back,complete,show,release,toast,contexts})=>{const a=await open('A',{hold:true,fail:true});await back();await open('B');await complete(1);await show('Detail B',false,'B');await release(a);await toast('A');await show('Detail B',false,'B');assert.deepEqual(contexts(),['702'])}],
 ['late A 200 while B pending',async({open,back,show,complete,release,noDetail,root})=>{const a=await open('A',{hold:true});await back();const b=await open('B',{hold:true});await release(a);
   if(after)await noDetail();else{await root.getByRole('heading',{level:1,name:'Detail A'}).waitFor();assert(await root.locator('textarea').isDisabled())}
   await release(b);await complete(1);await show('Detail B',false,'B')}],
 ['B 503 with only A cached: no wrong work or alias reads',async({open,back,show,complete,toast,miss,contexts})=>{await open('A');await complete(1);await back();await open('B',{fail:true});await toast('B');
   if(after){await miss();assert.deepEqual(contexts(),['701'])}else{await complete(2);await show('Detail A',true,'B');assert.deepEqual(contexts(),['701','701'])}}],
 ['same-ID B cache retained while loading, after 503, and normal later refresh',async({open,back,show,complete,release,root,toast,contexts})=>{await open('B');await complete(1);await back();const b=await open('B',{hold:true,fail:true});await root.getByRole('heading',{level:1,name:'Detail B'}).waitFor();await release(b);await toast('B');await complete(2);await show('Detail B',false,'B');await back();await open('B',{title:'Updated B'});await complete(3);await show('Updated B',false,'B');assert.deepEqual(contexts(),['702','702','702'])}],
 ['A → B → A stale same-ID result must not hide new editable A',async({open,back,show,complete,release,contexts})=>{const old=await open('A',{hold:true});await back();await open('B');await complete(1);await back();await open('A',{title:'Reopened A',expired:false});await complete(2);await show('Reopened A',false,'A');await release(old);await show(after?'Reopened A':'Detail A',!after,'A');assert.deepEqual(contexts(),['702','701'])}],
 ['fresh B detail 503 uses ordinary not-found path',async({open,toast,miss,contexts})=>{await open('B',{fail:true});await toast('B');await miss();assert.deepEqual(contexts(),[])}],
 ['cached B survives abandoned A before B revisit failure',async({open,back,show,complete,release,toast,miss,contexts})=>{await open('B');await complete(1);await back();const a=await open('A',{hold:true});await back();await release(a);await open('B',{fail:true});await toast('B');await complete(2);await show(after?'Detail B':'Detail A',!after,'B');assert.deepEqual(contexts(),after?['702','702']:['702','701'])}]
 ];
 const selected=process.env.CASE_FILTER?cases.filter(([n])=>new RegExp(process.env.CASE_FILTER).test(n)):cases;assert(selected.length);
 try{for(const [name,step] of selected)await run(browser,name,step);console.log('PASS cases',selected.length)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
