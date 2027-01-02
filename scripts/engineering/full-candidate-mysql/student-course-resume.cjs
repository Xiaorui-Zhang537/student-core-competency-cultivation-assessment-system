// Synthetic loopback student course-detail fixture. Run against one production build:
// node student-course-resume.cjs <dist> before|after [--smoke]
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const mime = { '.js':'application/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.json':'application/json','.png':'image/png','.woff2':'font/woff2' };
const profile = {id:'2002',username:'Synthetic',role:'STUDENT'};
const basic = [{id:12,title:'Synthetic second', orderIndex:2},{id:11,title:'Synthetic first',orderIndex:1}];
const normal = [{lessonId:'11',progress:100},{lessonId:'12',progress:21}];
const coursePath = '/student/courses/7';
const scenarios = [
  {name:'premature resume', race:true},
  {name:'positive progress independent of course percent', holdPercent:true},
  {name:'missing record uses lesson row progress', lessons:[basic[0],{...basic[1],progress:100}], progress:[]},
  {name:'failed progress uses row fallback', lessons:[basic[0],{...basic[1],isCompleted:true}], failed:true},
  {name:'all complete returns to earliest',progress:[{lessonId:11,progress:100},{lessonId:12,progress:100}],want:11},
  {name:'empty course has no resume destination',empty:true},
  {name:'manual lesson available while progress blocked',manual:true},
  {name:'new attempt on same course isolates previous pending response',remount:true},
];
const wait = ms => new Promise(r=>setTimeout(r,ms));
async function until(check,desc){for(let i=0;i<100;i++){if(await check())return;await wait(30)} assert.fail(desc);}

async function run(dist,base,browser,s) {
  const name = (base?'baseline':'candidate')+': '+s.name;
  const reads = [], writes = [], errors = [], gates=[], percentGates=[];
  const reply = (res, obj, code=200) => { res.writeHead(code,{'Content-Type':'application/json'}); res.end(JSON.stringify({code,message: code===200?'ok':'fixture unavailable',data:obj})); };
  const server = http.createServer((req,res)=>{(async()=>{
    const url=new URL(req.url,'http://127.0.0.1'), p=url.pathname;
    if (req.method!=='GET') {writes.push(req.method+' '+p); return reply(res,null,405);}
    if(p.startsWith('/api/')) {
      reads.push(p); let data=null;
      if(p==='/api/users/profile') data=profile;
      else if(p==='/api/courses/7') data={id:7,title:'Synthetic course'};
      else if(p==='/api/lessons/course/7') data=s.empty ? [] : s.lessons??basic;
      else if(p==='/api/lessons/course/7/student-progress'){
        const g={done:false,release(rows){if(g.done)return;g.done=true;reply(res,rows??s.progress??normal,s.failed?503:200);}};gates.push(g);return;
      } else if(p==='/api/students/courses/7/progress'){
        if(s.holdPercent){percentGates.push(()=>reply(res,{progress:70}));return;}
        data={progress:70};
      } else if(p==='/api/files/related') data=[{id:70,originalName:'synthetic-syllabus.pdf',fileSize:100}];
      else if(p==='/api/students/courses/7/participants') data={teachers:[],classmates:[]};
      else if(p==='/api/students/assignments') data={items:[{status:'pending'}],total:1};
      else if(/^\/api\/lessons\/\d+$/.test(p)) return reply(res,null,503); // stop lesson page before its progress reporter starts
      else data=/unread.*count/i.test(p)?0:[];
      return reply(res,data);
    }
    const file=path.extname(p)?path.resolve(dist,'.'+p):path.join(dist,'index.html');
    if(!file.startsWith(dist+path.sep)) return res.writeHead(404).end();
    try {const bytes=await fs.readFile(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream'});res.end(bytes);}
    catch {res.writeHead(404).end();}
  })().catch(()=>res.destroy());});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
  const page=await browser.newPage({serviceWorkers:'block'});page.setDefaultTimeout(9000);
  try {
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{localStorage.setItem('locale','zh-CN');localStorage.setItem('token','synthetic-token');localStorage.setItem('userId','2002');});
    await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
    await page.goto(origin+coursePath,{waitUntil:'domcontentloaded'});
    const resume=page.getByRole('button',{name:/^(继续学习|Continue Learning)$/i});
    const assets=page.getByText('synthetic-syllabus.pdf',{exact:true}).first();
    await resume.waitFor();await assets.waitFor();await until(()=>gates.length===1,name+': pending fixture');
    await until(()=>reads.includes('/api/students/courses/7/progress') && reads.includes('/api/students/assignments') && reads.includes('/api/students/courses/7/participants'),name+': independent reads');
    assert.equal(await resume.isDisabled(),!base,name+': initial pending');
    const perCoursePaths=['/api/courses/7','/api/lessons/course/7','/api/lessons/course/7/student-progress','/api/students/courses/7/progress','/api/files/related','/api/students/assignments','/api/students/courses/7/participants'];
    perCoursePaths.forEach(p=>assert.equal(reads.filter(x=>x===p).length,1,name+': '+p));
    assert(await page.getByRole('button',{name:/^(课程作业|Course Assignments)$/i}).isEnabled(),name);
    let destination;
    if(s.race) {
      await resume.evaluate(el=>el.click());
      if(base){await page.waitForURL('**/student/lessons/11');destination=11;gates[0].release();}
      else {
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        assert.equal(new URL(page.url()).pathname,coursePath);
        gates[0].release();await resume.click();await page.waitForURL('**/student/lessons/12');destination=12;
      }
    } else if(s.empty){
      const response=page.waitForResponse(r=>r.url().endsWith('student-progress'));gates[0].release();await response;
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      assert.equal(await resume.isDisabled(),!base);await resume.evaluate(el=>el.click());assert.equal(new URL(page.url()).pathname,coursePath);destination='none';
    } else if(s.manual||s.remount) {
      const row=page.locator('div.p-4.border.rounded-xl.glass-ultraThin').filter({has:page.getByRole('heading',{name:'Synthetic second'})});
      await row.getByRole('button').click();await page.waitForURL('**/student/lessons/12');
      if(s.remount){
        await page.goBack({waitUntil:'domcontentloaded'});await resume.waitFor();await until(()=>gates.length===2,name+': new request');
        const response=page.waitForResponse(r=>r.url().endsWith('student-progress'));gates[0].release([{lessonId:12,progress:100}]);await response;
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        assert.equal(await resume.isDisabled(),!base,name+': late first response cannot enable new instance');
        const latest=page.waitForResponse(r=>r.url().endsWith('student-progress'));gates[1].release();await (await latest).finished();
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        await resume.click();await page.waitForURL('**/student/lessons/12');
      } else {
        gates[0].release();await page.getByRole('button',{name:/重试|Retry/i}).first().waitFor();
        assert.equal(new URL(page.url()).pathname,'/student/lessons/12',name+': no late redirect');
      }
      destination=12;
    } else {
      // Wait for the row badge or the failed GET body to settle on the baseline, too.
      const response=page.waitForResponse(r=>r.url().endsWith('student-progress'));gates[0].release();await (await response).finished();
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const expected=s.want??12;
      await resume.click();await page.waitForURL('**/student/lessons/'+expected);destination=expected;
    }
    assert.deepEqual(writes,[],name+' unexpected writes');assert.deepEqual(errors,[],name+' JS errors');
    console.log(JSON.stringify({name,destination,courseProgressReads:gates.length,initialIndependentReads:perCoursePaths.length,writes:writes.length,errors:errors.length}));
  } catch(e) { console.error(name,new URL(page.url()).pathname,reads,errors,(await page.locator('body').innerText()).slice(0,1000));throw e; } finally {gates.forEach(g=>g.release());percentGates.forEach(f=>f());await page.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
}
(async()=>{
  const [dist, mode, flag] = process.argv.slice(2);
  assert(dist && ['before','after'].includes(mode) && (!flag || flag === '--smoke'), 'usage: <dist> before|after [--smoke]');
  const executablePath=process.env.CHROMIUM_EXECUTABLE;
  const browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage','--disable-gpu']});
  try {for(const s of flag === '--smoke' ? [scenarios[0]] : scenarios) await run(path.resolve(dist),mode==='before',browser,s);}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
