// Standalone production Vite output. No real data or network. Usage: node script.cjs DIST [--before].
const assert=require('node:assert/strict'), path=require('node:path');
const {chromium}=require('playwright');
const dist=path.resolve(process.argv[2]), before=process.argv.includes('--before'), origin='http://127.0.0.1:39819';
const p='/student/lessons/701', list='/student/courses', c='/student/courses/101';
const lp='/api/lessons/701';
const stageByPath=new Map([[lp,'lesson'],['/api/students/lessons/701','saved'],[lp+'/notes','notes'],[lp+'/materials','materials'],['/api/lessons/course/101','toc'],['/api/courses/101','title'],['/api/lessons/course/101/student-progress','progress'],[lp+'/progress','write'],['/api/assignments','tasks']]);
const stages=['lesson','saved','notes','materials','toc','title','progress','write','tasks'];
const row={id:701,courseId:101,title:'Synthetic lesson',content:'Controlled classroom example',chapterId:0,orderIndex:1};
const course={id:101,title:'Fixture course',progress:34}, note='Checked fixture note', task='Synthetic assignment';
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise};}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function run(browser,{name,hold,oldTail=[],failed=[],viaCourse=false,active=false,materialsRetry=0,stored=62,noWrite=false,nonempty=false}){
 const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:1000}, reducedMotion:'reduce'});
 page.setDefaultTimeout(26000);
 const received=deferred(), resume=deferred(), fulfilled=deferred(), errors=[], calls=[], events=[], writes=[], unexpectedWrites=[];
 const count={}, activeFailures=new Set(failed);
 let armed=!viaCourse;
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(o=>{if(location.origin===o){localStorage.setItem('token','fixture-only');localStorage.setItem('locale','zh-CN');}},origin);
 await page.route('**/*',async r=>{
   const {origin:host,pathname,searchParams}=new URL(r.request().url());
   if(host!==origin) return r.abort();
   if(!pathname.startsWith('/api/')){const file=path.resolve(dist,path.extname(pathname)?'.'+pathname:'index.html');if(!file.startsWith(dist+path.sep))return r.abort();return r.fulfill({path:file}).catch(()=>r.abort());}
   const ok=data=>r.fulfill({status:200,json:{code:200,data}});
   const stage=stageByPath.get(pathname), method=r.request().method();
   if(!['GET','HEAD','OPTIONS'].includes(method) && !(stage==='write' && armed))unexpectedWrites.push(method+' '+pathname);
   if(stage && armed){
     calls.push(stage); events.push(method+' '+pathname);
     const n=count[stage]=(count[stage]||0)+1;
     if(stage==='write'){writes.push(r.request().postDataJSON());assert.equal(method,'POST');}else assert.equal(method,'GET');
     const blocked=hold===stage&&n===1;
     if(blocked){received.resolve();await resume.promise;}
     try{
       if(activeFailures.has(stage)||(stage==='materials' && n<=materialsRetry))return await r.fulfill({status:503,json:{message:'fixture unavailable'}});
       const payload={lesson:row,saved:{progress:{progress:stored,rating:4}},notes:{notes:note},materials:nonempty?[{id:55,originalName:'Synthetic handout.txt'}]:[],toc:[row],title:course,progress:[{lessonId:701,progress:stored}],write:null,tasks:{items:[{id:813,title:task,status:'published',lessonId:701}]}};
       if(stage==='tasks'){assert.equal(searchParams.get('courseId'),'101');assert.equal(searchParams.get('size'),'200');}
       return await ok(payload[stage]);
     }finally{if(blocked)fulfilled.resolve();}
   }
   if(pathname==='/api/users/profile')return ok({id:12,username:'Synthetic student',role:'STUDENT'});
   if(pathname==='/api/students/my-courses/paged' || pathname==='/api/courses')return ok({items:searchParams.get('size')==='1000'?[]:[course],total:1,page:1,size:12});
   if(!armed && stage==='toc')return ok([row]);
   if(!armed && stage==='title')return ok(course);
   if(pathname==='/api/students/courses/101/progress')return ok({progress:34});
   if(pathname==='/api/students/courses/101/participants')return ok({});
   if(pathname==='/api/students/assignments')return ok({items:[],total:0});
   return ok(/count/.test(pathname)?0:[]);
 });
 try{
   if(viaCourse){
     await page.goto(origin+c,{waitUntil:'domcontentloaded'});
     await page.getByRole('heading',{name:row.title,exact:true}).waitFor();
     const entry=page.getByRole('heading',{name:row.title,exact:true}).locator('xpath=../../..').getByRole('button').first();
     armed=true;await entry.click();await page.waitForURL(origin+p);
   }else await page.goto(origin+p,{waitUntil:'domcontentloaded'});
   if(!active){
      await Promise.race([received.promise,pause(26000).then(()=>{throw Error('held request not reached');})]);
      const crumb=page.locator('nav a[href="/student/courses"]').filter({hasText:'我的课程'}).last();
      await crumb.click(); await page.waitForURL(origin+list); await page.getByRole('heading',{name:course.title,exact:true}).waitFor();
      const prefix=[...calls];resume.resolve();await fulfilled.promise;
      const expected=before?oldTail:[];for(let t=0;t<100&&calls.length<prefix.length+expected.length;t++)await pause(20);
      await page.waitForTimeout(325);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      assert.deepEqual(calls.slice(prefix.length),expected);
      assert.equal(page.url(),origin+list);
      assert.deepEqual(writes,hold==='write' || hold==='tasks'?[{progress:100}]:[]);
   }else{
      await page.getByText(row.content,{exact:true}).waitFor();await page.getByText(task,{exact:true}).waitFor();
      assert.equal(await page.locator('textarea').first().inputValue(),activeFailures.has('notes')?'':note);
      if(nonempty)await page.locator('a[download="Synthetic handout.txt"][href*="/files/55/download"]').waitFor();
      if(!activeFailures.has('title'))await page.locator('nav').getByText(course.title,{exact:true}).first().waitFor();
      const order=['lesson','saved','notes','materials','toc','title','progress',...(materialsRetry?['materials']:[]),...(noWrite?[]:['write']),'tasks'];
      assert.deepEqual(calls,order);assert.deepEqual(writes,noWrite?[]:[{progress:100}]);
   }
   assert.deepEqual(errors,[]);assert.deepEqual(unexpectedWrites,[]);
   console.log('PASS',name,'|',JSON.stringify(calls),'writes',JSON.stringify(writes));
 }catch(e){console.error('FAIL',name,JSON.stringify(events),'URL',page.url(),'DOM',(await page.locator('body').innerText({timeout:2000}).catch(()=>'' )).slice(0,1100));throw e;}
 finally{resume.resolve();await page.close();}
}
(async()=>{
 const exe=process.env.CHROMIUM_EXECUTABLE, binary=!exe&&(await import(require.resolve('@sparticuz/chromium'))).default;
 const browser=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await binary.executablePath(),args:binary.args,headless:true});
 console.log('Chromium',browser.version(),'before',before);
 const cases=[
 {name:'nonempty handout visible and completed progress preserved',active:true,stored:100,noWrite:true,nonempty:true},
 {name:'ordinary course detail → lesson: empty lesson updates to 100, assignment and saved note visible',active:true,viaCourse:true},
 {name:'ordinary already complete: no update',active:true,stored:100,noWrite:true},
 {name:'ordinary failed notes/title/material read reinstates material retry then completes',active:true,failed:['notes','title'],materialsRetry:1},
 {name:'ordinary both material reads fail: no completion write, assignment still visible',active:true,materialsRetry:2,noWrite:true},
 {name:'leave while metadata pending',hold:'lesson',oldTail:['saved','notes','materials']},
 {name:'leave while persisted progress pending',hold:'saved',oldTail:['notes','materials']},
 {name:'leave on notes (503)',hold:'notes',failed:['notes'],oldTail:['materials']},
 {name:'leave on primary materials (503): prior guard',hold:'materials',failed:['materials']},
 {name:'leave on table of contents',hold:'toc',oldTail:['title','progress']},
 {name:'leave on course title (503)',hold:'title',failed:['title'],oldTail:['progress']},
 {name:'leave on course progress: prior guard',hold:'progress'},
 {name:'leave during permitted completion write: do not cancel it or load assignments afterward',hold:'write',oldTail:['tasks']},
 {name:'leave on assignment request: in-flight read stays unchanged',hold:'tasks'}];
 try{for(const cfg of cases)await run(browser,cfg);
 console.log('TOTAL',cases.length);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
