// Synthetic production-SPA probe. Usage: node this.cjs path/to/dist base|after
// Requires playwright 1.65.2 and @sparticuz/chromium 158.0.1. No HTTP server or live account.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const {chromium} = require('playwright');
const dist = path.resolve(process.argv[2]), mode = process.argv[3];
assert.ok(['base','after'].includes(mode));
const origin = 'http://127.0.0.1:4173', login = {id: '2002',username:'fixture student',nickname:'Fixture Student',role:'STUDENT'};
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const mime = {'.css':'text/css','.js':'application/javascript','.html':'text/html','.svg':'image/svg+xml','.woff':'font/woff','.woff2':'font/woff2','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon'};
async function main() {
  await fs.access(path.join(dist,'index.html'));
  const {default: binary} = await import(require.resolve('@sparticuz/chromium'));
  const browser = await chromium.launch({args:binary.args, executablePath:await binary.executablePath(),headless:true});
  try {
    const page = await browser.newPage({serviceWorkers:'block',timezoneId:'UTC',viewport:{width:1420,height:960}});
    page.setDefaultTimeout(15000); console.error('Chromium',browser.version(),mode);
    const issues=[], api=[], results=[];
    page.on('pageerror', error => issues.push(error.message));
    await page.addInitScript(()=> {
      localStorage.setItem('locale','zh-CN');
      localStorage.setItem('token','fixture-only');
      localStorage.setItem('backgroundLight','none'); localStorage.setItem('backgroundDark','none');
      window.EventSource=class{addEventListener(){}close(){}};
      // Attribute browser callbacks by function *identity*, not by all animation-frame activity.
      // Learn the TextMorph callback only when it writes either heading span inside a native frame.
      const native = window.requestAnimationFrame.bind(window), seen = new Set();
      const prop = Object.getOwnPropertyDescriptor(Node.prototype,'textContent');
      let current = null, ticks = 0, all = 0;
      Object.defineProperty(Node.prototype,'textContent',{...prop,set(value) {
        if(current && this instanceof HTMLSpanElement && this.parentElement?.querySelector(':scope > svg#filters')) seen.add(current);
        return prop.set.call(this,value);
      }});
      window.requestAnimationFrame = callback => native(t=> {
        const previous=current; current=callback; all++;
        try { return callback(t); } finally { if(seen.has(callback)) ticks++; current=previous; }
      });
      window.__morphCounters=()=>({ticks,all,identified:seen.size});
    });
    await page.routeWebSocket('**/*',s=>s.close());
    await page.route('**/*', async route=>{
      const req=route.request(), u=new URL(req.url());
      if(u.origin!==origin) return route.abort();
      let data=[];
      if(u.pathname.startsWith('/api/')){
        api.push([req.method(),u.pathname]);
        if(req.method()!=='GET') return route.abort();
        if(u.pathname==='/api/users/profile') data=login;
        else if(u.pathname==='/api/students/dashboard'){
          const date=new Date(); date.setUTCDate(date.getUTCDate()+1); date.setUTCHours(12,23,0,0);
          data={stats:{activeCourses:1,pendingAssignments:1,overallProgress:73}, recentCourses:[{id:7,title:'Synthetic course',teacherName:'Fixture teacher',progress:73}],pendingAssignments:[{id:501,title:'Synthetic due tomorrow',courseTitle:'Synthetic course',dueDate:date.toISOString()}],recentGrades:[]};
        }else if(u.pathname==='/api/assignments/501/submission') data=null;
        else if(/unread.*count/i.test(u.pathname))data=0;
        else if(u.pathname.endsWith('/paged'))data={items:[],total:0};
        return route.fulfill({json:{code:200,data,message:'ok'}});
      }
      const file=path.resolve(dist,'.'+(path.extname(u.pathname)?u.pathname:'/index.html'));
      if(!file.startsWith(dist+path.sep)) return route.abort();
      try {return await route.fulfill({body:await fs.readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}
      catch {return route.fulfill({status:404,body:''});}
    });
    await page.goto(origin+'/student/dashboard',{waitUntil:'domcontentloaded'});
    await page.getByText('73.00%',{exact:true}).waitFor();
    console.error('dashboard mounted');
    const calendar=page.locator('div.max-w-lg').filter({has:page.locator('svg#filters')});
    const title=calendar.locator('div:has(> svg#filters) > span');
    const days=calendar.locator('div.flex.flex-wrap.gap-3 > *');
    const label=async i=>(await days.nth(i).locator('span').last().innerText()).trim().toLowerCase();
    const current=async i=>assert.equal((await title.last().textContent()).toLowerCase(),await label(i));
    const event=calendar.getByText('Synthetic due tomorrow',{exact:true});
    const hasEvent=async b=>assert.equal(await event.count(),b?1:0);
    const idle=async(name,active) => {
      console.error('measuring',name); await sleep(900);
      const measures = await page.evaluate(async (active)=>{
        const probes = active?Array.from(document.querySelector('svg#filters').parentElement.querySelectorAll(':scope > span')):[];
        let text=0, style=0;
        const observer = new MutationObserver(entries=>{for(const e of entries){if(e.type==='childList')text++;else if(e.type==='attributes')style++;}});
        for(const span of probes)observer.observe(span,{childList:true,attributes:true,attributeFilter:['style']});
        const before=window.__morphCounters(); let frames=0;
        await new Promise(resolve=>{const sample=()=> ++frames>=60?resolve():requestAnimationFrame(sample); requestAnimationFrame(sample);});
        await Promise.resolve(); observer.disconnect(); const after=window.__morphCounters();
        return {frames,text,style,componentFrames:after.ticks-before.ticks,identified:after.identified};
      },active);
      if(mode==='after'||!active) {assert.equal(measures.componentFrames,0); assert.equal(measures.text,0);assert.equal(measures.style,0);}
      else {assert.ok(measures.componentFrames>=50,JSON.stringify(measures));assert.ok(measures.text>0);}
      results.push({name,...measures}); console.error('PASS',name,measures);
    };
    assert.equal(await days.count(),7);
    await current(0); await hasEvent(false);
    await idle('initial dashboard',true);
    const start=(await page.evaluate(()=>window.__morphCounters())).ticks;
    await days.nth(1).click(); console.error('changed day'); await event.waitFor();
    await sleep(220); await current(1);
    assert.equal((await title.first().textContent()).toLowerCase(),await label(0));
    const transition=(await page.evaluate(()=>window.__morphCounters())).ticks-start;
    assert.ok(transition>0,'selecting a new day animates the heading');
    await idle('changed weekday with event',true); await current(1); await hasEvent(true);
    await days.nth(1).click(); await idle('reselect same day',true); await current(1);
    await days.nth(2).click(); await sleep(120); await days.nth(4).click(); await sleep(80); await days.nth(1).click();
    await idle('rapid changes, latest event wins',true); await current(1); await hasEvent(true);
    const nav = await page.getByRole('button',{name:/^(课程|我的课程|Courses|My Courses)$/i}).first().elementHandle();
    // Navigate in the first frame that actually paints two different labels, not after a guessed delay.
    const departing = await days.nth(0).evaluate(async (day,button)=>{
      const spans=document.querySelector('svg#filters').parentElement.querySelectorAll(':scope > span');
      day.click();
      return new Promise((resolve,reject)=>{
        const stop=setTimeout(()=>reject(Error('weekday transition was not observed before exit')),5000);
        const wait=()=>{
          const [old,next]=Array.from(spans,x=>x.textContent);
          if(old!==next && old && next){clearTimeout(stop);button.click();resolve({old,next});}
          else requestAnimationFrame(wait);
        };requestAnimationFrame(wait);
      });
    },nav);
    assert.notEqual(departing.old,departing.next);
    await page.waitForURL('**/student/courses'); await title.first().waitFor({state:'detached'}); assert.equal(await title.count(),0); await idle('left while morphing',false);
    await page.getByRole('button',{name:/^(工作台|仪表盘|Dashboard)$/i}).first().click();
    await page.waitForURL('**/student/dashboard'); await page.getByText('73.00%',{exact:true}).waitFor();
    await idle('dashboard remount',true); await current(0); await hasEvent(false);
    assert.deepEqual(issues,[]);
    const getDash=api.filter(([method,p])=>method==='GET'&&p==='/api/students/dashboard').length;
    assert.equal(getDash,2); assert.deepEqual(api.filter(([m])=>m!=='GET'),[]);
    console.log(JSON.stringify({mode,results,transitionFrames:transition,departingLabels:departing,dashboardGet:getDash,pageErrors:issues,assertions:'calendar selection / events / rapid changes / active exit / remount / zero non-GET requests passed'},null,2));
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
