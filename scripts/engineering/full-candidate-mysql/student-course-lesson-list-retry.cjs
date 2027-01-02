// Compiled-DOM fixture. Synthetic local interception only; no backend, account or model.
// node student-course-lesson-list-retry.cjs <dist> before|after [--smoke]
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:39808';
const course = '/api/courses/7', list = '/api/lessons/course/7', progress = list+'/student-progress';
const percent = '/api/students/courses/7/progress', files = '/api/files/related', participants = '/api/students/courses/7/participants', assignments = '/api/students/assignments';
const primary = [course,list,progress,percent,files,participants,assignments];
const rows = [{id:12,title:'Second synthetic lesson',orderIndex:2},{id:11,title:'First synthetic lesson',orderIndex:1}];
const statuses = [{lessonId:11,progress:100},{lessonId:12,progress:20}];
const mime={'.js':'application/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.json':'application/json','.png':'image/png','.woff2':'font/woff2'};
const scenarios = ['repeated failure then wrapped rows','recovery to empty','pending per-lesson progress','unmount during retry','ordinary 404','initial empty','initial healthy','full-detail retry','English 429','HTTP 408','business envelope 503','transient then 404'];
function gate(){let release;const promise=new Promise(r=>release=r);return {promise,release};}
async function run(dist,browser,s,after){
  const reads=[],writes=[],errors=[],hold=gate(),holdProgress=gate(),started=gate(),protectedPaths=new Set(primary);
  const english=s==='English 429';
  const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});page.setDefaultTimeout(6500);
  const count=p=>reads.filter(r=>r.pathname===p).length;
  const countList=()=>count(list);
  const targetQueries=()=>reads.filter(r=>r.pathname===list).map(r=>r.search);
  const notList=()=>reads.filter(r=>protectedPaths.has(r.pathname)&&r.pathname!==list).map(r=>r.pathname+r.search).sort();
  const stamp=()=>page.waitForFunction(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))),null,{timeout:5000});
  const maybeDouble = loc=>loc.evaluate(el=>{el.click();el.click();});
  page.on('pageerror',e=>errors.push(e.message));
  try {
    await page.addInitScript(locale=>{window.EventSource=class {static CLOSED=2; static OPEN=1; addEventListener(){} removeEventListener(){} close(){} };localStorage.setItem('locale',locale);localStorage.setItem('token','synthetic-token');localStorage.setItem('userId','2002');},english?'en-US':'zh-CN');
    if(page.routeWebSocket)await page.routeWebSocket('**/*',()=>{});
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url()),p=u.pathname;if(u.origin!==origin)return route.abort();
      if(route.request().method()!=='GET'){writes.push(route.request().method()+' '+p);return route.fulfill({status:405,body:''});}
      const reply=(data,status=200,code=status)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify({code,message:code===200?'ok':'synthetic read failed',data})}).catch(()=>{});
      if(!p.startsWith('/api/')){
        const file=path.extname(p)?path.resolve(dist,'.'+p):path.join(dist,'index.html');
        if(!file.startsWith(dist+path.sep))return route.abort();
        try{return await route.fulfill({body:await fs.readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}catch{return route.abort().catch(()=>{});}
      }
      reads.push(u);
      if(p==='/api/users/profile')return reply({id:'2002',username:'Synthetic',role:'STUDENT'});
      if(p===course)return s==='full-detail retry'&&count(course)===1?reply(null,503):reply({id:7,title:'Synthetic course'});
      if(p===list){
        const n=countList();
        if(s==='initial empty')return reply([]);
        if(s==='initial healthy')return reply(rows);
        if(s==='ordinary 404')return reply(null,404);
        if(n===1){
          if(english)return reply(null,429);
          if(s==='HTTP 408')return reply(null,408);
          if(s==='business envelope 503')return reply(null,200,503);
          return reply(null,503);
        }
        if(s==='transient then 404')return reply(null,404);
        if(n===2&&['repeated failure then wrapped rows','unmount during retry'].includes(s)){started.release();await hold.promise;return reply(null,503);}
        return reply(s==='recovery to empty'?[]:{items:rows});
      }
      if(p===progress){if(s==='pending per-lesson progress')await holdProgress.promise;return reply(statuses);}
      if(p===percent)return s==='repeated failure then wrapped rows'?reply(null,503):reply({progress:70});
      if(p===files)return reply([{id:70,originalName:'synthetic-syllabus.pdf',fileSize:100}]);
      if(p===participants)return reply({teachers:[],classmates:[]});
      if(p===assignments)return reply({items:[{status:'pending'}],total:1});
      if(/^\/api\/lessons\/\d+$/.test(p))return reply(null,503); // before lesson-page progress writes can start
      return reply(/unread.*count/i.test(p)?0:[]);
    });
    await page.goto(origin+'/student/courses/7',{waitUntil:'domcontentloaded'});
    const resume=page.getByRole('button',{name:/^(继续学习|Continue Learning)$/i});
    const retry=page.getByRole('alert').getByRole('button',{name:/^(重试|Retry)$/i});
    const lesson=page.getByRole('heading',{name:'First synthetic lesson'});
    const materials=page.getByText('synthetic-syllabus.pdf',{exact:true}).first();
    let destination='none';
    if(s==='full-detail retry'){
      await retry.waitFor();
      for(const p of primary)assert.equal(count(p),p===course||p===list?1:0,p);
      await retry.click();await lesson.waitFor();await materials.waitFor();await stamp();
      for(const p of primary)assert.equal(count(p),p===course||p===list?2:1,p);
    }else{
      await materials.waitFor();await resume.waitFor();await stamp();
      for(const p of primary)assert.equal(count(p),1,p);
      const siblings=notList();
      if(s==='initial healthy'){await lesson.waitFor();assert(await resume.isEnabled());assert.equal(await retry.count(),0);}
      else if(!after||['ordinary 404','initial empty'].includes(s)){
        assert(await resume.isDisabled());assert.equal(await retry.count(),0);assert.equal(await lesson.count(),0);
      }else{
        await page.getByText(english?'The lesson list could not be loaded.':'课时目录暂时无法加载。',{exact:true}).waitFor();assert(await resume.isDisabled());
        const expectEmpty=s==='recovery to empty'||s==='transient then 404';
        const emptyRead=expectEmpty?page.waitForResponse(r=>new URL(r.url()).pathname===list):null;
        await maybeDouble(retry);
        if(s==='repeated failure then wrapped rows'||s==='unmount during retry'){
          await Promise.race([started.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('missing retry request')),6000).unref())]);await stamp();assert.equal(countList(),2);assert.equal(await retry.count(),0);
          const firstRead=page.waitForResponse(r=>new URL(r.url()).pathname===list);
          if(s==='unmount during retry'){
            await page.getByRole('button',{name:/^(课程作业|Course Assignments)$/i}).click();
            await page.waitForURL('**/student/assignments?courseId=7');await resume.waitFor({state:'detached'});
            hold.release();await (await firstRead).finished();await stamp();assert.equal(await retry.count(),0);assert.equal(countList(),2);
            assert.equal(count(progress),1);assert.equal(count(percent),1);assert.equal(count(course),1);
            assert.equal(new URL(page.url()).pathname,'/student/assignments');destination='assignments';
          }else{hold.release();await (await firstRead).finished();await retry.waitFor();await maybeDouble(retry);}
        }
        if(s!=='unmount during retry'){
          if(expectEmpty){
            await (await emptyRead).finished();await page.getByRole('status').filter({hasText:/加载/}).waitFor({state:'hidden'});await stamp();
            assert.equal(await retry.count(),0);assert.equal(await lesson.count(),0);assert(await resume.isDisabled());
          }else{
            await lesson.waitFor();assert.equal(await retry.count(),0);
            if(s==='pending per-lesson progress'){
              assert(await resume.isDisabled());const settled=page.waitForResponse(r=>new URL(r.url()).pathname===progress);holdProgress.release();await (await settled).finished();
            }
            await page.getByText(/1\s*\/\s*2\s*(已完成|completed)/i).waitFor();
            if(s==='repeated failure then wrapped rows'){
              // Overall GET failed while list was empty; existing per-lesson map supplies 50% after directory repair.
              const bar=page.locator('.h-2 > .transition-all').first();assert.equal(await bar.evaluate(e=>e.style.width),'50%');
            }
            assert(await resume.isEnabled());assert.deepEqual(notList(),siblings);
            await resume.click();await page.waitForURL('**/student/lessons/12');destination=12;
          }
          assert.deepEqual(notList(),siblings);
          assert.equal(countList(),s==='repeated failure then wrapped rows'?3:2);
        }
      }
    }
    assert.equal(new Set(targetQueries()).size,1);assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
    console.log(JSON.stringify({mode:after?'after':'before',scenario:s,listReads:countList(),courseReads:count(course),lessonProgressReads:count(progress),overallProgressReads:count(percent),destination,writes:writes.length,errors:errors.length}));
  } catch(e) {console.error(s,reads.map(u=>u.pathname),errors,(await page.locator('body').innerText()).slice(-1600));throw e;}
  finally{hold.release();holdProgress.release();await page.close();}
}
(async()=>{
  const [dist,mode,flag]=process.argv.slice(2);assert(dist&&['before','after'].includes(mode)&&(!flag||flag==='--smoke'),'usage: <dist> before|after [--smoke]');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
  try{for(const s of flag?scenarios.slice(0,1):scenarios)await run(path.resolve(dist),browser,s,mode==='after');}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
