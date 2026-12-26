// Manual paired check; never contacts a live service. Build frontend first.
// NODE_PATH=<browser-deps>/node_modules node <script> <dist> [--baseline]
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const origin = 'http://127.0.0.1:49271';
const dist = path.resolve(process.argv[2] || 'frontend/dist');
const baseline = process.argv.includes('--baseline');
const teacher = { id: '19', username: 'fixture teacher', nickname: 'Fixture Teacher', role: 'TEACHER' };
const course = { id: '701', title: 'Fixture Seminar', teacherId: '19', description: 'Fixture course' };
const lesson = (id, title) => ({id, courseId: 701, title, weight: 1});
const choices = [
  {id: 8100, lessonId: 11, title: 'Earlier duplicate', assignmentType: 'course_bound'},
  {id: '8101', lesson_id: '11', title: 'Workshop map', assignmentType: 'course_bound'},
  {id: 8102, lessonId: 12, title: 'Field notebook', assignmentType: 'course_bound'},
  {id: 8103, title: 'Reference item', assignmentType: 'course_bound'},
  // Compatibility mapping: separate legacy assignmentId reference to a listed option.
  {assignmentId: 8103, lesson_id: '14', assignmentType: 'normal'},
];
const lessons = [
  [lesson(11, 'A'), lesson(12, 'B'), lesson(13,'C')],
  [lesson(12, 'B revised'), lesson('11','A revised'), lesson(14,'D new'), lesson(15,'E new')],
  [],
  [lesson(15, 'E returned'), lesson(11, 'A returned')],
];
const mime = {'.js':'application/javascript', '.css':'text/css', '.html':'text/html', '.svg':'image/svg+xml',
  '.woff2':'font/woff2', '.woff':'font/woff', '.png':'image/png', '.ico':'image/x-icon'};
function gate() { let release; const promise = new Promise(resolve => { release=resolve; }); return { promise, release }; }
async function main() {
  await fs.access(path.join(dist,'index.html'));
  const { default: binary } = await import(pathToFileURL(require.resolve('@sparticuz/chromium')).href);
  const browser = await chromium.launch({headless:true, args:binary.args,
    executablePath: process.env.CHROMIUM_EXECUTABLE || await binary.executablePath()});
  try {
    const context = await browser.newContext({serviceWorkers:'block', locale:'en-US', reducedMotion:'reduce',
      viewport:{width:1440,height:1000}});
    context.setDefaultTimeout(20000);
    let page=await context.newPage();
    const errors=[], writes=[], reads=[];
    const initialAssignments = gate();
    let phase=0, empty=false, orphanAssignmentRead=false;
    const collectErrors=p=>p.on('pageerror',e=>errors.push(e.message));
    collectErrors(page); context.on('page',collectErrors);
    // All requests are intercepted; unknown/external origins cannot reach the network.
    await context.route('**/*', async route => {
      const req=route.request(), url=new URL(req.url()), p=url.pathname;
      if (url.origin!==origin) return route.abort();
      if (req.method()!=='GET') { writes.push(req.method()+' '+p); return route.fulfill({status:405}); }
      if (p.startsWith('/api/')) {
        reads.push(p);
        let data=[];
        if (p==='/api/users/profile') data=teacher;
        else if (p==='/api/courses/701') data=course;
        else if (p==='/api/lessons/course/701') data=lessons[phase];
        else if (p==='/api/assignments') {
          if (url.searchParams.get('courseId')!=='701'||url.searchParams.get('size')!=='100'||url.searchParams.get('page')!=='1') orphanAssignmentRead=true;
          await initialAssignments.promise;
          data={items:empty?[]:choices,total:empty?0:choices.length};
        } else if (p==='/api/notifications/stream') return route.fulfill({status:200,contentType:'text/event-stream',body:': fixture\n\n'});
        return route.fulfill({json:{code:200,message:'ok',data}});
      }
      const file=p==='/teacher/courses/701' ? path.join(dist,'index.html') : path.resolve(dist,'.'+p);
      if (!file.startsWith(dist+path.sep)) return route.abort();
      try { return await route.fulfill({body:await fs.readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'}); }
      catch { return route.fulfill({status:404,body:''}); }
    });
    await context.addInitScript(expectedOrigin=>{
      if (location.origin===expectedOrigin) { localStorage.setItem('locale','en-US'); localStorage.setItem('token','synthetic-teacher'); }
    },origin);
    const row=title=>page.locator('[draggable="true"]').filter({has:page.getByText(title,{exact:true})});
    async function labels(entries) {
      for (const [title,label] of Object.entries(entries))
        await row(title).getByRole('button',{name:label,exact:true}).waitFor();
    }
    async function refresh(index) {
      phase=index;
      const read=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/lessons/course/701');
      await page.getByRole('button',{name:'Reload',exact:true}).click();
      await read;
    }
    // Synchronize on the held GET, not a guessed binding before the response.
    await Promise.all([
      page.waitForRequest(r=>new URL(r.url()).pathname==='/api/assignments'),
      page.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'}),
    ]);
    await row('A').waitFor();
    initialAssignments.release();
    await labels({A:'Workshop map',B:'Field notebook',C:'Unbound'});
    await refresh(1);
    await labels({'B revised':baseline?'Unbound':'Field notebook','A revised':baseline?'Unbound':'Workshop map',
      'D new':baseline?'Unbound':'Reference item','E new':'Unbound'});
    assert.equal(await row('C').count(),0,'removed lesson must stay removed');
    await refresh(2);
    await row('B revised').waitFor({state:'detached'});
    assert.equal(await page.locator('[draggable="true"]').count(),0);
    await refresh(3);
    await labels({'E returned':'Unbound','A returned':baseline?'Unbound':'Workshop map'});
    assert.equal(reads.filter(p=>p==='/api/assignments').length,1,'refresh must reuse the loaded assignment list');
    assert.equal(reads.filter(p=>p==='/api/lessons/course/701').length,4);
    // Fresh mount in same app/locale: missing bindings must not leak from previous visit.
    empty=true; phase=0;
    await page.close();
    page=await context.newPage();
    await Promise.all([
      page.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments'),
      page.goto(origin+'/teacher/courses/701',{waitUntil:'domcontentloaded'}),
    ]);
    await labels({A:'Unbound',B:'Unbound',C:'Unbound'});
    await refresh(1);
    await labels({'A revised':'Unbound','B revised':'Unbound','D new':'Unbound','E new':'Unbound'});
    assert.equal(reads.filter(p=>p==='/api/assignments').length,2);
    assert.equal(reads.filter(p=>p==='/api/lessons/course/701').length,6);
    assert.equal(orphanAssignmentRead,false);
    assert.deepEqual(writes,[]); assert.deepEqual(errors,[]);
    console.log(JSON.stringify({build:baseline?'baseline':'candidate',initial:'A/B bound, C unbound',
      refresh:baseline?'A/B/D unbound (defect)':'A/B/D bound; E unbound',
      removed:'C absent',empty:'no rows',returning:baseline?'A unbound':'A bound',noAssignments:'all unbound',
      assignmentsGET:2,lessonsGET:6,writes:writes.length,pageErrors:errors.length}));
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
