// Usage: NODE_PATH=<browser deps> node this.cjs <production dist> before|after
// Normal student list → submission detail, fixture API and bundles served entirely in-memory.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright');
const dist=path.resolve(process.argv[2]),mode=process.argv[3];assert(['before','after'].includes(mode));
const origin='http://127.0.0.1:39842', list='/student/assignments', detail=list+'/701/submit';
const delay=ms=>new Promise(r=>setTimeout(r,ms)), gate=()=>{let open;const promise=new Promise(r=>open=r);return {open,promise}};
const until=async(fn,msg)=>{for(let t=0;t<300;t++){if(await fn())return;await delay(30)}throw Error(msg)};
const names={title:'Fixture reading',lesson:'Fixture lesson',feedback:'Checked by fixture teacher',report:'Fixture report note',content:'My fixture essay',teacher:'Task sheet.pdf',first:'Draft image.png',second:'Draft notes.txt',rel:'Submitted portfolio.pdf'};
const routeMap=new Map([['/api/assignments/701','assignment'],['/api/lessons/702','lesson'],['/api/assignments/701/submission','submission'],['/api/files/81/info','info81'],['/api/files/82/info','info82'],['/api/grades/student/12/assignment/701','grade'],['/api/ability/student/report/latest-by-context','context'],['/api/ability/student/report/latest','latest']]);
const normal=['assignment','lesson','submission','teacher','info81','info82','related','grade','context'];
async function run(browser,s){
 const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1400,height:950}});
 page.setDefaultTimeout(14000);
 const root=page.locator('main.flex-1'),seen=gate(),release=gate(),done=gate();
 const calls=[],hits=[],writes=[],errors=[];let armed=false,left=false,round=0;
 const assignment={id:701,title:names.title,assignmentType:s.regular?'normal':'course_bound',lessonId:702,courseId:101,courseTitle:'Fixture course',status:'published',dueDate:s.expired?'2001-01-01T10:00:00Z':null,maxScore:100};
 const submission={id:901,assignmentId:701,status:s.status||'GRADED',fileIds:s.noIds?[]:[81,82],content:names.content};
 const file=(id,originalName)=>({id,originalName,fileSize:128});
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(host=>{if(location.origin===host){localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');window.EventSource=class{addEventListener(){} close(){}}}},origin);
 await page.routeWebSocket('**/*',ws=>ws.close());
 await page.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url()),p=u.pathname;
   if(u.origin!==origin)return r.abort();
   if(!p.startsWith('/api/')){const f=path.resolve(dist,path.extname(p)?'.'+p:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}});
   if(req.method()!=='GET'){writes.push(req.method()+' '+p);return r.abort()}
   if(p==='/api/users/profile')return ok({id:'12',role:'STUDENT',username:'Fixture student'});
   if(p==='/api/students/assignments')return ok(left&&!s.reenter?{items:[],total:0}:{items:[assignment],total:1});
   if(p==='/api/students/my-courses/paged')return ok({items:[],total:0});
   let stage=routeMap.get(p);
   if(p==='/api/files/related')stage=u.searchParams.get('purpose')==='submission'?'related':'teacher';
   if(stage==='submission'&&(!armed||(s.reenter&&left&&new URL(page.url()).pathname===list)))return ok(null);
   if(!stage)return ok(/count/.test(p)?0:[]);
   if(!armed)return ok([]);
   if(s.missing&&stage==='submission'&&new URL(page.url()).pathname===list)return ok(null);
   calls.push(stage);if(stage==='assignment')round++;
   const currentRound=round;
   if(stage==='related')assert.equal(u.searchParams.get('relatedId'),'901');
   if(stage==='teacher'){assert.equal(u.searchParams.get('purpose'),'assignment_attachment');assert.equal(u.searchParams.get('relatedId'),'701')}
   if(stage==='context'&&!left){assert.equal(u.searchParams.get('assignmentId'),'701');assert.equal(u.searchParams.get('courseId'),'101');assert.equal(u.searchParams.get('submissionId'),s.noSub?null:'901')}
   const held=stage===s.hold && currentRound===1;if(held){seen.open();await release.promise}
   const report={overallScore:84,recommendations:names.report,createdAt:'2026-01-01T00:00:00Z'};
   const data={assignment,lesson:{id:702,title:names.lesson},submission:s.noSub?null:{...submission,content:currentRound===2?'Freshly edited fixture essay':names.content},teacher:[file(70,names.teacher)],info81:file(81,names.first),info82:file(82,names.second),related:s.emptyRelated?[]:[file(85,names.rel)],grade:{score:84,feedback:names.feedback},context:report,latest:report};
   try{if(currentRound===1&&(s.fail||[]).includes(stage))return await r.fulfill({status:503,json:{message:'fixture read unavailable'}});return await ok(data[stage])}
   finally{hits.push(stage);if(held)done.open()}
 });
 const visible=name=>root.getByText(name,{exact:true}).first().waitFor();
 const observation=()=>({calls:[...calls],errors:[...errors],writes:[...writes]});
 try{
  await page.goto(origin+list,{waitUntil:'domcontentloaded'});await visible(names.title);
  const btn=root.getByText(names.title,{exact:true}).locator('xpath=../../..').getByRole('button').first();
  await root.locator('[role=status] .loading-spinner').waitFor({state:'hidden'});
  await btn.waitFor();armed=true;await btn.click();await page.waitForURL(origin+detail);
  if(s.hold){
    await until(()=>calls.includes(s.hold),'hold not reached '+s.hold);
    if(s.hold==='info81')await until(()=>calls.includes('info82'),'parallel info not reached');
    if(s.preview){await visible(names.first);await visible(names.second);const row=root.getByText(names.first,{exact:true}).locator('..');assert.equal(await row.getByRole('button').count(),2);assert.equal(await root.locator('textarea').inputValue(),names.content)}
    if(s.exit){
      left=true;
      if(s.coursesExit){
        await page.getByRole('button',{name:'我的课程',exact:true}).click();await page.waitForURL(origin+'/student/courses');
        await root.getByRole('heading',{name:'我的课程',exact:true}).waitFor();
      }else{await page.goBack({waitUntil:'commit'});await page.waitForURL(origin+list);await root.locator('input.search-field').waitFor()}
    }
    if(s.reenter){
      await visible(names.title);await root.locator('[role=status] .loading-spinner').waitFor({state:'hidden'});
      await root.getByText(names.title,{exact:true}).locator('xpath=../../..').getByRole('button').first().click();await page.waitForURL(origin+detail);
      await visible(names.report);assert.equal(await root.locator('textarea').inputValue(),'Freshly edited fixture essay');
      assert.deepEqual(calls,[...normal,...normal]); // old context is still held; all new-mount reads completed
    }
    const cursor=calls.length;
    release.open();await done.promise;
    if(s.exit){
      const expect=mode==='before'?s.tail:[];
      await until(()=>calls.length>=cursor+expect.length,'missing tail '+expect);
      await page.waitForTimeout(350);assert.deepEqual(calls.slice(cursor),expect);
      if(s.coursesExit){
        if(mode==='before'){await page.waitForURL(origin+list);await root.locator('input.search-field').waitFor();await page.getByText('作业不存在',{exact:true}).first().waitFor()}
        else{assert.equal(page.url(),origin+'/student/courses');await root.getByRole('heading',{name:'我的课程',exact:true}).waitFor();assert.equal(await page.getByText('作业不存在',{exact:true}).count(),0)}
      }else if(s.reenter){assert.equal(page.url(),origin+detail);await visible(names.feedback);assert.equal(await root.locator('textarea').inputValue(),'Freshly edited fixture essay')}
      else{assert.equal(page.url(),origin+list);await root.locator('input.search-field').waitFor()}
    }
  }
  if(s.missing){
    await page.waitForURL(origin+list);await root.locator('input.search-field').waitFor();
    assert.deepEqual(calls.filter(k=>k!=='submission'),['assignment']); // list owns its ordinary row badge reads
    await page.getByText('作业不存在',{exact:true}).first().waitFor();
  }else if(!s.exit){
    const last=(s.fail||[]).includes('context')?'latest':'context';
    await until(()=>hits.includes(last),'report read not complete');
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.deepEqual(calls,s.order||normal);
    if(!(s.fail||[]).includes('teacher'))await visible(names.teacher);
    if(!s.regular && !(s.fail||[]).includes('lesson'))await root.locator('nav').getByText(names.lesson,{exact:true}).waitFor();
    const textarea=root.locator('textarea');assert.equal(await textarea.inputValue(),s.noSub?'':names.content);assert.equal(await textarea.isDisabled(),!!s.expired);
    if(!s.noSub){
      if(s.emptyRelated || (s.fail||[]).includes('related')){await visible(names.first);await visible(names.second);assert.equal(await root.getByText(names.rel,{exact:true}).count(),0)}
      else{await visible(names.rel);assert.equal(await root.getByText(names.first,{exact:true}).count(),0);assert.equal(await root.getByText(names.second,{exact:true}).count(),0)}
      if(submission.status==='GRADED'){await visible(names.feedback);await visible(names.report)}
    }
  }
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);console.log('PASS',s.name,JSON.stringify(calls));
 }catch(e){console.error('FAIL',s.name,JSON.stringify(observation()),page.url(),(await root.innerText({timeout:1000}).catch(()=>'' )).slice(0,700));throw e}
 finally{release.open();await page.close()}
}
(async()=>{
 const binary=(await import(require.resolve('@sparticuz/chromium'))).default;
 const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});console.log('Chromium',browser.version(),mode);
 const cases=[
 {name:'graded: per-ID editable preview precedes held authoritative related row',hold:'related',preview:true},
 {name:'empty related retains both individual files',emptyRelated:true},
 {name:'related 503 retains both previews; context failure uses global report',fail:['related','context'],order:[...normal,'latest']},
 {name:'individual info 503 still recovers related file',fail:['info81']},
 {name:'no file IDs uses related list and no info calls',noIds:true,order:normal.filter(i=>!i.startsWith('info'))},
 {name:'unsubmitted regular work bypasses lesson and attachment details',noSub:true,regular:true,order:['assignment','submission','teacher','grade','context']},
 {name:'past due regular submitted assignment stays read only',regular:true,expired:true,status:'SUBMITTED',order:normal.filter(x=>x!=='lesson')},
 {name:'active failure: ordinary unavailable detail redirects to list',missing:true,fail:['assignment']},
 {name:'failed teacher attachments and lesson do not block grade or report',fail:['teacher','lesson']},
 {name:'reopen same assignment while old context is held: current mount completes; only old fallback stops',hold:'context',fail:['context'],exit:true,reenter:true,tail:['latest']},
 {name:'navigate to My Courses during late failed detail: do not yank student back to assignments',hold:'assignment',exit:true,coursesExit:true,fail:['assignment'],tail:[]},
 {name:'exit while detail pending',hold:'assignment',exit:true,tail:['lesson','submission','teacher','grade','context']},
 {name:'exit while breadcrumb pending',hold:'lesson',exit:true,tail:['submission','teacher','grade','context']},
 {name:'exit while submission pending',hold:'submission',exit:true,tail:['teacher','grade','context']},
 {name:'exit while teacher file read fails',hold:'teacher',exit:true,fail:['teacher'],tail:['grade','context']},
 {name:'exit during parallel file details',hold:'info81',exit:true,tail:['grade','context']},
 {name:'exit while submission-related list pending',hold:'related',exit:true,preview:true,tail:['grade','context']},
 {name:'exit while grade read succeeds',hold:'grade',exit:true,tail:['context']},
 {name:'exit while grade read fails',hold:'grade',exit:true,fail:['grade'],tail:['context']},
 {name:'exit while context 503 would start global fallback',hold:'context',exit:true,fail:['context'],tail:['latest']},
 {name:'exit while global fallback already in flight',hold:'latest',exit:true,fail:['context'],tail:[]}
 ];
 const selected=process.env.CASE_FILTER?cases.filter(s=>new RegExp(process.env.CASE_FILTER).test(s.name)):cases;
 try{for(const s of selected)await run(browser,s);console.log('PASS cases',selected.length)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
