const assert=require('node:assert/strict'), fs=require('node:fs/promises'), http=require('node:http'), path=require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { chromium } = require(path.resolve(process.argv[5]));
const dist=path.resolve(process.argv[2]), port=Number(process.argv[3]), executablePath=path.resolve(process.argv[4]);
const [submissionId, gradeId] = process.argv.slice(6).map(Number);
if (![port, submissionId, gradeId].every(Number.isSafeInteger) || port < 1 || port > 65535 ||
    submissionId < 1 || gradeId < 1) throw new Error('Expected a local port and synthetic IDs.');
const MIME={'.js':'application/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.png':'image/png','.woff2':'font/woff2'};
const observed=[];
const server=http.createServer(async(req,res)=>{
 // Preserve the browser-facing authority as a normal same-origin reverse proxy.
 const authority='127.0.0.1:'+server.address().port;
 if(req.headers.host!==authority)return res.writeHead(400).end();
 const pathname=new URL(req.url,'http://'+authority).pathname;
 if(pathname.startsWith('/api/')){
  const upstream=http.request({hostname:'127.0.0.1',port,method:req.method,path:req.url,headers:{...req.headers,host:authority}},r=>{
   observed.push([req.method,pathname,r.statusCode]);
   res.writeHead(r.statusCode,r.headers);
   r.pipe(res);
  });
  upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
  req.pipe(upstream);
  res.on('close',()=>{if(!res.writableFinished)upstream.destroy()});
  return;
 }
 const f=path.resolve(dist,path.extname(pathname)?'.'+pathname:'index.html');
 if(!f.startsWith(dist+path.sep))return res.writeHead(404).end();
 try {const bytes=await fs.readFile(f);res.writeHead(200,{'Content-Type':MIME[path.extname(f)]??'application/octet-stream'});res.end(bytes);}
 catch {res.writeHead(404).end();}
});
const pw='Synthetic-Run1-Test-Only', answer='Revised browser fixture: second attempt after teacher return.';
const filename='browser-fixture.txt', file=Buffer.from('Classroom synthetic attachment.\n');
const feedback='Full browser fixture: your explanation is clear, and the final step could cite the observation.';
const activate=locator=>locator.click();
let stage='startup', browser, contexts=[];
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath,headless:true,chromiumSandbox:true,args:['--disable-background-networking']});
  async function login(role,id,destination,username='fixture'+role) {
    const frontDoor=destination||"/"+role+"/dashboard";
    stage='login '+role;
    const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',acceptDownloads:true,viewport:{width:1440,height:1050}});
    contexts.push(ctx);
    await ctx.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await ctx.addInitScript(()=>{localStorage.setItem('locale','zh-CN'); const n=Number(sessionStorage.getItem('__fixtureReload')||0); sessionStorage.setItem('__fixtureReload',String(n+1));});
    const page=await ctx.newPage(); page.setDefaultTimeout(55000);
    const logged=page.waitForResponse(r=>is(r,'POST','/api/auth/login'));
    await page.goto(origin+(destination || '/auth/login'),{waitUntil:'domcontentloaded'});
    await page.waitForURL(u=>u.pathname==='/auth/login');
    await page.locator('input#username').fill(username);
    await page.locator('input#password').fill(pw);
    const generation=await page.evaluate(()=>Number(sessionStorage.getItem('__fixtureReload')));
    await page.locator('form button[type=submit]').click();
    const acct=await good(await logged);
    assert.equal(acct.user.id,id);
    await page.waitForURL(u=>u.pathname===frontDoor);
    await page.waitForFunction(([expected,old])=>location.pathname===expected&&Number(sessionStorage.getItem('__fixtureReload'))>old&&document.readyState!=='loading', [frontDoor,generation]);
    await page.locator('body').waitFor();
    console.log('PASS real browser login '+role+' landing at '+frontDoor);
    return page;
  }
  function is(r,method,route) {
    const u=new URL(r.url());return u.origin===origin&&r.request().method()===method&&(typeof route==='string'?u.pathname===route:route.test(u.pathname));
  }
  async function good(response) {
    assert.equal(response.status(),200,JSON.stringify({path:new URL(response.url()).pathname,http:response.status()}));
    const j=await response.json();
    assert.equal(j.code,200,JSON.stringify({path:new URL(response.url()).pathname,code:j.code,message:j.message}));
    return j.data;
  }
  async function verifyBrowserReport(teacher) {
    const reportPath = '/api/teachers/analytics/course/7/students';
    const rankingResponse = (page, size=10) => teacher.waitForResponse(r => {
      const params = new URL(r.url()).searchParams;
      return is(r, 'GET', reportPath) && params.get('page') === String(page) &&
        params.get('size') === String(size) && params.get('sortBy') === 'radar' &&
        (params.get('includeStudentOptions') === 'true') === (page === 1);
    });
    const pick = teacher.getByRole('button', {name:'选为分析对象', exact:true});
    const rankingRows = teacher.locator('li').filter({has:pick});
    async function assertRanking(response, page, count, batch=count) {
      const data = await good(response);
      assert.equal(data.total, 11);
      assert.equal(data.items.length, batch);
      const visible = data.items.slice(0,count);
      await teacher.locator('.pg-current').filter({hasText:new RegExp('^'+page+'$')}).waitFor();
      for (const [index, item] of visible.entries()) {
        await rankingRows.nth(index).getByText(item.studentName, {exact:true}).waitFor();
      }
      assert.equal(await rankingRows.count(), count);
      return visible.map(item => Number(item.studentId));
    }
    stage = 'open classroom analytics and verify the first ranking page';
    const pageOne = rankingResponse(1);
    await teacher.goto(origin + '/teacher/analytics?courseId=7', {waitUntil:'domcontentloaded'});
    await teacher.getByRole('heading', {name:'学生表现排行', exact:true}).waitFor();
    const ids = await assertRanking(await pageOne, 1, 10);

    stage = 'click next in the ranking and verify the second page';
    const [pageTwo] = await Promise.all([rankingResponse(2), teacher.getByRole('button', {name:'下一页', exact:true}).click()]);
    ids.push(...await assertRanking(pageTwo, 2, 1));
    ids.sort((a,b)=>a-b);
    assert.deepEqual(ids, Array.from({length:11}, (_,i)=>2001+i));

    stage = 'download whole classroom CSV from page two in the browser';
    const [download, exported] = await Promise.all([
      teacher.waitForEvent('download'),
      teacher.waitForResponse(r=>is(r,'GET',reportPath+'/export')),
      teacher.getByRole('button', {name:'导出报告', exact:true}).click()
    ]);
    assert.equal(exported.status(), 200);
    assert.match(await exported.headerValue('content-type') ?? '', /^text\/csv\b/i);
    assert.equal(download.suggestedFilename(), 'course_7_students.csv');
    const downloadedPath = await download.path();
    assert.deepEqual(await fs.readFile(downloadedPath), await exported.body());
    const records = JSON.parse(execFileSync('python3', ['-c',
      "import csv,json,sys\nwith open(sys.argv[1],encoding='utf-8',newline='') as f: print(json.dumps(list(csv.DictReader(f,strict=True))))",
      downloadedPath], {encoding:'utf8',timeout:5000}));
    assert.deepEqual(records.map(row=>Number(row.studentId)).sort((a,b)=>a-b), ids);
    const graded = records.find(row=>row.studentId==='2001');
    assert.equal(graded.studentName, '合成学生, "课堂测试"');
    assert.equal(Number(graded.averageGrade), 89);
    console.log('PASS actual analytics ranking ten plus one and browser whole-class CSV from page two; UTF-8 name and revised 89 preserved');
  }
  if (process.argv.includes('--admin-radar-only')) {
    const admin = await login('admin',101,'/admin/courses');
    stage = 'administrator opens console and sees the populated all-date radar';
    const response = admin.waitForResponse(r=>is(r,'GET','/api/admin/dashboard/ability-radar-overview') &&
      new URL(r.url()).searchParams.get('days')==='0');
    await admin.goto(origin+'/admin/console',{waitUntil:'domcontentloaded'});
    const radar = await good(await response);
    assert.equal(radar.days,0);
    assert.deepEqual(radar.dimensions.map(x=>[Number(x.value),Number(x.sampleSize)]),
      [[63.33,3],[55,3],[58.67,3],[56.67,3],[89,1]]);
    const title = admin.getByText('整体五维能力雷达',{exact:true});
    await title.waitFor();
    const chart = title.locator('../..').locator('canvas');
    await chart.first().waitFor({state:'visible'});
    await admin.getByText('当前时间窗口暂无有效能力评估数据，已展示基础维度占位。',{exact:true}).waitFor({state:'detached'});
    console.log('PASS real administrator console loaded populated radar and rendered its chart');
    return;
  }
  if (process.argv.includes('--admin-overview-only')) {
    const admin = await login('admin',101,'/admin/courses');
    const old = process.argv.includes('--admin-roster-baseline');
    async function visit(id,tab,expectedTotal,expectedActive) {
      stage = 'administrator overview count for course '+id+' and '+tab;
      const detailPath = '/api/admin/courses/'+id;
      const statsPath = '/api/teachers/analytics/course/'+id;
      const rosterPath = statsPath+'/students';
      const sizes=[];
      const track = req=>{
        const u = new URL(req.url());
        if (u.origin===origin && u.pathname===rosterPath && req.method()==='GET') sizes.push(u.searchParams.get('size'));
      };
      admin.on('request',track);
      try {
        const wait = route=>admin.waitForResponse(r=>is(r,'GET',route));
        const pageOf = size=>admin.waitForResponse(r=>is(r,'GET',rosterPath) && new URL(r.url()).searchParams.get('size')===size);
        const detail = wait(detailPath), summary = wait(statsPath);
        const tiny = old ? pageOf('1') : null;
        const full = tab === 'students' ? pageOf('20') : null;
        await admin.goto(origin+'/admin/courses/'+id+'?tab='+tab,{waitUntil:'domcontentloaded'});
        assert.equal((await good(await detail)).activeEnrollments,expectedActive);
        assert.equal((await good(await summary)).totalStudents,expectedTotal);
        if (tiny) assert.equal((await good(await tiny)).total,expectedTotal);
        if (full) {
          const rows = await good(await full);
          assert.equal(rows.total,expectedTotal);
          assert.deepEqual(rows.items.map(r=>r.studentId).sort((a,b)=>a-b),[2001,2002,2003]);
        }
        const studentTab=admin.getByRole('button').filter({has:admin.getByText('学生',{exact:true})});
        await studentTab.getByText(expectedTotal?String(expectedTotal):'--',{exact:true}).waitFor();
        assert.equal(await studentTab.getAttribute('aria-pressed'),String(tab==='students'));
        await admin.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.equal(sizes.filter(x=>x==='1').length,old?1:0);
        assert.equal(sizes.filter(x=>x==='20').length,full?1:0);
        return JSON.stringify([id,tab,expectedTotal,expectedActive,sizes.length]);
      } finally {
        admin.off('request',track);
      }
    }
    const records = [];
    for (const [id,tab,total,active] of [[18,'content',3,2],[18,'students',3,2],[19,'reports',0,0]])
      records.push(await visit(id,tab,total,active));
    console.log('PASS administrator overview tabs and active/completed/dropped/deleted distinctions: '+records.join(' '));
    return;
  }
  if (process.argv.includes('--admin-roster-only')) {
    const admin = await login('admin',101,'/admin/courses');
    const courseTitle = 'Synthetic test course';
    const coursesPath = '/api/admin/courses';
    const studentsPath = '/api/teachers/analytics/course/7/students';
    const forSearch = (endpoint, key, value) => admin.waitForResponse(r=>
      is(r,'GET',endpoint) && new URL(r.url()).searchParams.get(key)===value);
    stage = 'administrator searches the course catalog through the browser';
    const [catalog] = await Promise.all([
      admin.waitForResponse(r=>{
        const p=new URL(r.url()).searchParams;
        // KPI counts use the same endpoint and query but size=1, sometimes with a status.
        return is(r,'GET',coursesPath)&&p.get('query')===courseTitle
          &&p.get('page')==='1'&&p.get('size')==='20'&&!p.has('status');
      }),
      admin.getByPlaceholder('搜索',{exact:true}).fill(courseTitle)
    ]);
    const courses = await good(catalog);
    assert.equal(courses.total,1);
    assert.equal(Number(courses.items[0].id),7);
    const course = admin.getByRole('row').filter({has:admin.getByText(courseTitle,{exact:true})});
    await course.getByRole('cell',{name:'11',exact:true}).waitFor();

    const initialRequests = [];
    function trackInitialRoster(request) {
      const u = new URL(request.url());
      if (u.origin===origin && request.method()==='GET' && u.pathname===studentsPath &&
          u.searchParams.get('page')==='1' && u.searchParams.get('size')==='20' &&
          !u.searchParams.has('search')) initialRequests.push(u.search);
    }
    admin.on('request',trackInitialRoster);
    stage = 'administrator opens the enrolled-student panel of the chosen course';
    const [roster] = await Promise.all([
      admin.waitForResponse(r=>is(r,'GET',studentsPath) && new URL(r.url()).searchParams.get('size')==='20'),
      course.getByRole('button',{name:'查看',exact:true}).click()
    ]);
    await admin.waitForURL(u=>u.pathname==='/admin/courses/7');
    const all = await good(roster);
    assert.equal(all.total,11);
    const ids = all.items.map(row=>Number(row.studentId)).sort((a,b)=>a-b);
    assert.deepEqual(ids,Array.from({length:11},(_,j)=>2001+j));
    const studentRow = number => admin.getByRole('row').filter({has:admin.getByRole('cell',{name:String(number),exact:true})});
    for (const id of ids) await studentRow(id).waitFor();
    await studentRow(2001).getByRole('cell',{name:'89.0',exact:true}).waitFor();
    admin.off('request',trackInitialRoster);
    const old = process.argv.includes('--admin-roster-baseline');
    assert.equal(initialRequests.length,1, 'initial page-size-20 roster requests');
    assert.equal(new Set(initialRequests).size,1,'initial calls must have identical query parameters');
    console.log('ADMIN_ROSTER_REQUESTS='+initialRequests.length);
    console.log('ADMIN_ROSTER_RESPONSE='+createHash('sha256').update(JSON.stringify(all)).digest('hex'));

    stage = 'administrator filters the roster and exports only the matching student';
    const keyword = '合成学生';
    const search = admin.getByPlaceholder('搜索姓名/用户名/学号',{exact:true});
    const [filtered] = await Promise.all([forSearch(studentsPath,'search',keyword),search.fill(keyword)]);
    const one = await good(filtered);
    assert.equal(one.total,1);
    assert.equal(Number(one.items[0].studentId),2001);
    await studentRow(2001).waitFor();
    await studentRow(2002).waitFor({state:'detached'});
    const [download,response] = await Promise.all([
      admin.waitForEvent('download'),
      forSearch(studentsPath+'/export','search',keyword),
      admin.getByRole('button',{name:'导出CSV',exact:true}).click()
    ]);
    assert.equal(response.status(),200);
    assert.match(await response.headerValue('content-type') ?? '',/^text\/csv\b/i);
    assert.equal(download.suggestedFilename(),'course_7_students.csv');
    const localPath = await download.path();
    assert.deepEqual(await fs.readFile(localPath),await response.body());
    const contents = JSON.parse(execFileSync('python3',['-c',
      "import csv,json,sys\nwith open(sys.argv[1],encoding='utf-8',newline='') as f: print(json.dumps(list(csv.DictReader(f,strict=True))))",
      localPath],{encoding:'utf8',timeout:5000}));
    assert.equal(contents.length,1);
    assert.equal(contents[0].studentId,'2001');
    assert.equal(contents[0].studentName,'合成学生, "课堂测试"');
    assert.equal(Number(contents[0].averageGrade),89);

    stage = 'administrator sees an empty roster for a nonmatching ordinary search';
    const absent = 'synthetic-roster-no-match';
    const [empty] = await Promise.all([forSearch(studentsPath,'search',absent),search.fill(absent)]);
    const none = await good(empty);
    assert.equal(none.total,0);
    assert.deepEqual(none.items,[]);
    await admin.getByText('无内容',{exact:true}).first().waitFor();
    await studentRow(2001).waitFor({state:'detached'});
    console.log('PASS administrator browser searched catalog, viewed all eleven students, filtered CSV to one matching grade and saw an empty roster');

    stage = 'hold the earlier ordinary search until the newer result is visible';
    const nextTerm = 'reportfixture2002';
    // Keep the actual loopback API response intact; control only delivery order.
    const slowFilter = u=>u.origin===origin && u.pathname===studentsPath &&
      u.searchParams.get('search')===keyword;
    let release;
    let reached;
    const gate = new Promise(resolve=>{release=resolve});
    const holding = new Promise(resolve=>{reached=resolve});
    const hold = async route => {
      const real = await route.fetch({timeout:15000});
      reached(real.status());
      await gate;
      await route.fulfill({response:real});
    };
    await admin.route(slowFilter,hold);
    try {
      const delayed = forSearch(studentsPath,'search',keyword);
      await search.fill(keyword);
      const guard = setTimeout(()=>reached(null),20000);
      let status;
      try { status = await holding; } finally { clearTimeout(guard); }
      assert.equal(status,200,'real earlier search reached relay before the new search');
      const [latest] = await Promise.all([forSearch(studentsPath,'search',nextTerm),search.fill(nextTerm)]);
      const latestData = await good(latest);
      assert.deepEqual(latestData.items.map(row=>Number(row.studentId)),[2002]);
      await studentRow(2002).waitFor();
      stage = 'release the real earlier response and check which row remains';
      release();
      const earlier = await good(await delayed);
      assert.deepEqual(earlier.items.map(row=>Number(row.studentId)),[2001]);
      if (old) {
        await studentRow(2001).waitFor();
        await studentRow(2002).waitFor({state:'detached'});
        console.log('PASS baseline: earlier response replaced the visible result of the newer search');
      } else {
        // Allow Axios resolution, Vue rendering and a completed browser frame after reading the body.
        await admin.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        await studentRow(2002).waitFor();
        assert.equal(await studentRow(2001).count(),0);
        console.log('PASS candidate: earlier response did not replace the newer visible search result');
      }
      assert.equal(await search.inputValue(),nextTerm);
    } finally {
      release();
      await admin.unroute(slowFilter,hold);
    }
    return;
  }
  if (process.argv.includes('--reminder-only')) {
    const student = await login('student',2002,undefined,'reportfixture2002');
    const other = await login('student',2003,undefined,'reportfixture2003');
    const teacher = await login('teacher',9,'/teacher/assignments/1058/submissions');
    const bell = student.getByRole('button',{name:'通知中心',exact:true});
    const badge = student.locator('.notification-bell .glass-badge');
    const message = '作业《Synthetic full app run》提醒：请尽快提交。';
    assert.equal(await badge.count(),0);
    async function openBeforeSend(page) {
      let listRequests = 0;
      page.on('request',r=>{
        if (r.method()==='GET' && new URL(r.url()).pathname==='/api/notifications/my') ++listRequests;
      });
      const [initial] = await Promise.all([
        page.waitForResponse(r=>is(r,'GET','/api/notifications/my')),
        page.getByRole('button',{name:'通知中心',exact:true}).click()
      ]);
      assert.equal((await good(initial)).items.length,0);
      const menu = page.locator('.notification-dropdown');
      await menu.waitFor();
      await menu.locator('.loading-state').waitFor({state:'detached'});
      assert.equal(listRequests,1);
      return {entry:menu.locator('.notification-item').filter({has:page.getByText(message,{exact:true})}),
        listRequests:()=>listRequests};
    }
    stage = 'both students open empty notification lists before teacher sends';
    const studentList = await openBeforeSend(student);
    const otherList = await openBeforeSend(other);
    assert.ok(observed.filter(r=>r[0]==='GET'&&r[1]==='/api/notifications/stream'&&r[2]===200).length>=2);
    await teacher.bringToFront();
    stage = 'teacher uses the assignment reminder button';
    const [sent] = await Promise.all([
      teacher.waitForResponse(r=>is(r,'POST','/api/assignments/1058/remind-unsubmitted')),
      teacher.getByRole('button',{name:'提醒未提交',exact:true}).click()
    ]);
    const result = await good(sent);
    assert.equal(result.successCount,10);
    assert.equal(result.failCount,0);
    await student.bringToFront();
    stage = 'student receives notification toast and unread badge without a reload';
    await student.getByText(message,{exact:true}).first().waitFor();
    await badge.filter({hasText:/^1$/}).waitFor();
    const entry = studentList.entry;
    stage = 'both already-open lists receive the persisted reminder without refetching';
    await Promise.all([entry.locator('.glass-dot').waitFor(),otherList.entry.locator('.glass-dot').waitFor()]);
    assert.equal(await entry.count(),1);
    assert.equal(await otherList.entry.count(),1);
    assert.equal(studentList.listRequests(),1);
    assert.equal(otherList.listRequests(),1);
    console.log('PASS two already-open notification lists received one live reminder each without another list request');

    stage = 'student clicks the unread bell item and marks the correct notification as read';
    await entry.locator('.glass-dot').waitFor();
    const [read] = await Promise.all([
      student.waitForResponse(r=>is(r,'PUT',/^\/api\/notifications\/\d+\/read$/)),
      entry.click()
    ]);
    await good(read);
    const id = new URL(read.url()).pathname.split('/')[3];
    await student.waitForURL(u=>u.pathname==='/student/notifications/'+id);
    await student.getByText(message,{exact:true}).first().waitFor();
    await badge.waitFor({state:'detached'});
    await student.reload({waitUntil:'domcontentloaded'});
    await student.getByRole('heading',{name:'作业提醒',exact:true}).waitFor();
    await bell.click();
    await entry.waitFor();
    assert.equal(await entry.locator('.glass-dot').count(),0);
    await badge.waitFor({state:'detached'});
    await bell.click();
    stage = 'student follows the persisted reminder link to the matching assignment';
    await student.getByRole('button',{name:'查看详情',exact:true}).click();
    await student.waitForURL(u=>u.pathname==='/student/assignments/1058/submit');
    await student.getByRole('heading',{name:'Synthetic full app run',exact:true}).waitFor();
    assert.equal(await otherList.entry.locator('.glass-dot').count(),1);
    console.log('PASS teacher reminded ten students; live toast and badge, first read persisted and linked to the assignment, second still unread');
    return;
  }
  if (process.argv.includes('--chat-only')) {
    const dialogs = page => page.locator('[role=dialog][aria-labelledby=chatDrawerTitle]');
    async function open(page) {
      await page.getByRole('button', {name:'聊天', exact:true}).click();
      await dialogs(page).first().waitFor();
      assert.equal(await dialogs(page).count(), 1);
      return dialogs(page);
    }
    async function close(page) {
      await page.keyboard.press('Escape');
      await dialogs(page).first().waitFor({state:'detached'});
    }
    const teacher = await login('teacher',9);
    const student = await login('student',2001);
    const admin = await login('admin',101,'/admin/console');
    stage = 'check one chat drawer and close in all signed-in layouts';
    for (const page of [teacher,student,admin]) {
      await page.bringToFront();
      await open(page);
      await close(page);
    }
    console.log('PASS one chat drawer and Escape close in teacher, student and admin layouts');

    stage = 'teacher opens chat with own enrolled student and sends one message';
    await teacher.bringToFront();
    const teacherDialog = await open(teacher);
    await teacherDialog.getByRole('button', {name:'联系人',exact:true}).click();
    await teacherDialog.getByRole('button', {name:'合成学生, "课堂测试"',exact:true}).click();
    const message = 'Fixture: classroom chat still works from the single drawer.';
    await teacherDialog.locator('textarea').fill(message);
    const sendPath = '/api/chat/messages';
    const before = observed.filter(r=>r[0]==='POST'&&r[1]===sendPath).length;
    const [sent] = await Promise.all([
      teacher.waitForResponse(r=>is(r,'POST',sendPath)),
      teacherDialog.getByRole('button',{name:'发送',exact:true}).click()
    ]);
    await good(sent);
    await teacherDialog.getByText(message,{exact:true}).first().waitFor();
    await close(teacher);
    assert.equal(observed.filter(r=>r[0]==='POST'&&r[1]===sendPath).length,before+1);

    stage = 'student reloads and reads the message in the normal conversation';
    await student.bringToFront();
    await student.reload({waitUntil:'domcontentloaded'});
    const studentDialog = await open(student);
    await studentDialog.getByRole('button',{name:/fixtureteacher/}).first().click();
    await studentDialog.getByText(message,{exact:true}).last().waitFor();
    await close(student);
    console.log('PASS teacher sent one message; student reloaded, reopened and read it');
    return;
  }
  if (process.argv.includes('--analytics-ranking-switch')) {
    const teacher=await login('teacher',9,'/teacher/dashboard');
    const empty=teacher.getByText('暂无学生排行数据',{exact:true});
    const pick=teacher.getByRole('button',{name:'选为分析对象',exact:true});
    const choose=async label=>{
      await teacher.locator('.ui-pill--select').first().click();
      await teacher.getByRole('button',{name:label,exact:true}).last().click();
    };
    const expectLastOption = async option => {
      const studentMenu = teacher.locator('.ui-pill--select').filter({hasText:/^请选择学生$/});
      await studentMenu.click();
      await teacher.locator('.ui-popover-menu').getByRole('button',{name:option.studentName,exact:true}).waitFor();
      await studentMenu.click();
    };
    const hit=(url,id,size,page=1,options=false)=>{
      const u=new URL(url);
      return u.origin===origin && u.pathname==='/api/teachers/analytics/course/'+id+'/students' &&
        u.searchParams.get('size')===String(size) && u.searchParams.get('page')===String(page) &&
        u.searchParams.get('sortBy')==='radar' && (u.searchParams.get('includeStudentOptions')==='true')===options;
    };
    const response=(id,size=10,page=1,options=page===1)=>teacher.waitForResponse(r=>hit(r.url(),id,size,page,options));
    const made=[];
    teacher.on('request',r=>made.push(r.url()));
    stage='open empty analytics directly';
    const initial=response(19);
    await teacher.goto(origin+'/teacher/analytics?courseId=19',{waitUntil:'domcontentloaded'});
    const noStudents=await good(await initial);
    assert.equal(noStudents.total,0);
    assert.deepEqual(noStudents.studentOptions,[]);
    await empty.waitFor();
    stage='hold older real ranking responses and switch course';
    let release,ready;
    const gate=new Promise(r=>release=r), reached=new Promise(r=>ready=r);
    const routeOlder=u=>hit(u,7,10,1,true);
    const paused=async route=>{
      const result=await route.fetch({timeout:15000});
      assert.equal(result.status(),200);
      ready();
      await gate;
      await route.fulfill({response:result});
    };
    await teacher.route(routeOlder,paused);
    try {
      const earlier=response(7);
      await choose('Synthetic test course');
      await Promise.race([reached, new Promise((_,r)=>{const t=setTimeout(()=>r(Error('older request not observed')),15000);t.unref()})]);
      await teacher.waitForURL(u=>u.searchParams.get('courseId')==='7');
      const next=response(19);
      await choose('Empty overview fixture');
      await teacher.waitForURL(u=>u.searchParams.get('courseId')==='19');
      assert.equal((await good(await next)).total,0);
      await empty.waitFor();
      release();
      assert.equal((await good(await earlier)).total,11);
      await teacher.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      assert.equal(await pick.count(),0);
      await empty.waitFor();
      assert.equal(await teacher.locator('.ui-pill--select').first().innerText(),'Empty overview fixture');
      assert.equal(made.filter(u=>hit(u,7,10,1,true)).length,1);
      assert.equal(made.filter(u=>hit(u,7,10)).length,0);
    } finally {
      release();
      await teacher.unroute(routeOlder,paused);
    }
    stage='normal pagination then switch from page two';
    const pool=response(7);
    await choose('Synthetic test course');
    const full=await good(await pool);
    assert.equal(full.total,11);
    assert.equal(full.items.length,10);
    assert.equal(full.studentOptions.length,11);
    assert.deepEqual(full.studentOptions.slice(0,10),full.items.map(({studentId,studentName})=>({studentId,studentName})));
    assert.equal(await teacher.locator('.ui-pill--select').first().innerText(),'Synthetic test course');
    await pick.nth(9).waitFor();
    assert.equal(await pick.count(),10);
    for (const [i,item] of full.items.slice(0,10).entries()) {
      await teacher.locator('li').filter({has:pick}).nth(i)
        .getByText(item.studentName,{exact:true}).waitFor();
    }
    await expectLastOption(full.studentOptions[10]);
    const [p2]=await Promise.all([response(7,10,2),teacher.getByRole('button',{name:'下一页',exact:true}).click()]);
    const pg2=await good(p2);
    assert.equal(pg2.items.length,1);
    assert.equal(pg2.studentOptions,undefined);
    assert.equal(full.studentOptions[10].studentId,pg2.items[0].studentId);
    await teacher.getByText(pg2.items[0].studentName,{exact:true}).first().waitFor();
    assert.equal(await pick.count(),1);
    const existing=made.filter(u=>hit(u,19,10,1,true)).length;
    const finalPool=response(19);
    await choose('Empty overview fixture');
    assert.equal((await good(await finalPool)).total,0);
    await empty.waitFor();
    assert.equal(made.filter(u=>hit(u,19,10,1,true)).length-existing,1);
    assert.equal(made.filter(u=>hit(u,19,10)).length,0);
    stage='simulate a rolled-back backend that omits studentOptions';
    const projected=u=>hit(u,7,10,1,true);
    const oldResponse=async route=>{
      const real=await route.fetch({timeout:15000});
      const json=await real.json();
      delete json.data.studentOptions;
      await route.fulfill({response:real,json});
    };
    await teacher.route(projected,oldResponse);
    try {
      const legacy=response(7,1000,1,false);
      await choose('Synthetic test course');
      const data=await good(await legacy);
      assert.equal(data.total,11);
      assert.equal(data.studentOptions,undefined);
      assert.deepEqual(data.items.slice(0,10),full.items);
      assert.deepEqual(data.items.map(({studentId,studentName})=>({studentId,studentName})),full.studentOptions);
      await pick.nth(9).waitFor();
      assert.equal(await pick.count(),10);
      assert.equal(made.filter(u=>hit(u,7,1000)).length,1);
      await expectLastOption(full.studentOptions[10]);
    } finally {
      await teacher.unroute(projected,oldResponse);
    }
    console.log('PASS actual MySQL analytics projected roster and ranking parity, stale course, native pagination and legacy fallback');
    return;
  }

  if (process.argv.includes('--analytics-export-context')) {
    const teacher=await login('teacher',9,'/teacher/dashboard');
    const before=process.argv.includes('--export-context-baseline');
    const match=(u,path)=>u.origin===origin&&u.pathname===path;
    const send=(route,data)=>route.fulfill({status:200,json:{code:200,data}});
    const csv=Buffer.from('courseId,studentId\n7,2001\n','utf8');
    await teacher.route(u=>match(u,'/api/teachers/ability/radar'),route=>send(route,{dimensions:[]}));
    await teacher.route(u=>match(u,'/api/teachers/ability/radar/compare'),route=>send(route,{dimensions:[]}));
    await teacher.route(u=>match(u,'/api/teachers/ability/dimension-insights'),route=>send(route,{items:[]}));
    await teacher.route(u=>u.origin===origin&&/\/api\/teachers\/analytics\/course\/(7|20)\/students$/.test(u.pathname),route=>{
      const items=new URL(route.request().url()).pathname.includes('/7/')?
        [{studentId:2001,studentName:'Synthetic export learner',dimensionScores:{},radarClassification:'D',radarArea:0}]:[];
      return send(route,{items,total:items.length});
    });
    const cases=[
      ['report','/api/teachers/analytics/course/7/students/export','导出报告','course_7_students.csv','course_20_students.csv'],
      ['radar','/api/teachers/ability/radar/export','导出CSV','radar_7.csv','radar_20.csv'],
      ['compare','/api/teachers/ability/radar/compare/export','导出CSV','radar_compare_7_2001.csv','radar_compare_20_null.csv'],
    ];
    for(const [mode,path,label,expected,stale] of cases) {
      stage='export context: '+mode;
      await teacher.goto(origin+'/teacher/analytics?courseId=7&studentId=2001',{waitUntil:'domcontentloaded'});
      await teacher.getByRole('button',{name:'已选为分析对象',exact:true}).waitFor();
      if(mode==='compare'){
        const toggle=teacher.locator('button[aria-pressed].glass-interactive').first();
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-pressed'),'true');
      }
      let release;
      const gate=new Promise(r=>release=r);
      const matches=u=>match(u,path);
      const hold=async route=>{
        await gate;
        await route.fulfill({status:200,contentType:'text/csv',body:csv});
      };
      await teacher.route(matches,hold);
      try {
        const requested=teacher.waitForRequest(r=>matches(new URL(r.url())));
        const downloaded=teacher.waitForEvent('download');
        await teacher.getByRole('button',{name:label,exact:true}).click();
        const request=await requested;
        if (mode==='compare') {
          assert.equal(request.method(),'POST');
          assert.equal(String(request.postDataJSON().courseId),'7');
          assert.equal(String(request.postDataJSON().studentId),'2001');
        } else {
          assert.equal(request.method(),'GET');
          if(mode==='radar'){
            assert.equal(new URL(request.url()).searchParams.get('courseId'),'7');
            assert.equal(new URL(request.url()).searchParams.get('studentId'),'2001');
          }
        }
        await teacher.locator('.ui-pill--select').first().click();
        await teacher.getByRole('button',{name:'Second analytics fixture',exact:true}).last().click();
        await teacher.waitForURL(u=>u.searchParams.get('courseId')==='20'&&!u.searchParams.has('studentId'));
        release();
        const download=await downloaded;
        assert.equal(download.suggestedFilename(),before?stale:expected);
        assert.deepEqual(await fs.readFile(await download.path()),csv);
        console.log('PASS '+mode+' export retained requested bytes; filename '+download.suggestedFilename());
      } finally {
        release();
        await teacher.unroute(matches,hold);
      }
    }
    return;
  }

  if (process.argv.includes('--analytics-student-scope')) {
    const old=process.argv.includes('--scope-baseline');
    const teacher=await login('teacher',9,'/teacher/dashboard');
    const radar='/api/teachers/ability/radar', insights='/api/teachers/ability/dimension-insights';
    const matches=(u,p)=>u.origin===origin&&u.pathname===p;
    const respond=(route,data)=>route.fulfill({status:200,json:{code:200,data}});
    const requests=[];
    await teacher.route(u=>matches(u,radar),route=>{
      const q=new URL(route.request().url()).searchParams;
      requests.push({type:'radar',course:q.get('courseId'),student:q.get('studentId')});
      return respond(route,{dimensions:[]});
    });
    await teacher.route(u=>matches(u,insights),route=>{
      const body=route.request().postDataJSON();
      requests.push({type:'insights',course:String(body.courseId),student:String(body.studentId)});
      return respond(route,{items:[]});
    });
    await teacher.route(u=>u.origin===origin&&/\/api\/teachers\/analytics\/course\/(7|20)\/students$/.test(u.pathname),route=>{
      const second=new URL(route.request().url()).pathname.includes('/20/');
      return respond(route,{total:1,items:[{studentId:second?2995:2001,studentName:second?'Synthetic Second Learner':'Synthetic First Learner',dimensionScores:{},radarArea:0,radarClassification:'D'}]});
    });
    const req=(course,student,type='radar')=>teacher.waitForRequest(r=>{
      const u=new URL(r.url());
      if(type==='insights') {
        if(!matches(u,insights))return false;
        const body=r.postDataJSON(); return String(body.courseId)===course&&String(body.studentId)===student;
      }
      return matches(u,radar)&&u.searchParams.get('courseId')===course&&u.searchParams.get('studentId')===student;
    });
    const choose=async label=>{
      await teacher.locator('.ui-pill--select').first().click();
      await teacher.getByRole('button',{name:label,exact:true}).last().click();
    };
    stage='choose a learner in course 7';
    await teacher.goto(origin+'/teacher/analytics?courseId=7',{waitUntil:'domcontentloaded'});
    const first=req('7','2001','insights');
    await teacher.getByRole('button',{name:'选为分析对象',exact:true}).first().click();
    await first;
    await teacher.waitForURL(u=>u.searchParams.get('studentId')==='2001');
    stage='switch course through the picker';
    const second=req('20',old?'2001':null);
    await choose('Second analytics fixture');
    await second;
    await teacher.waitForURL(u=>u.searchParams.get('courseId')==='20'&&(old?u.searchParams.get('studentId')==='2001':!u.searchParams.has('studentId')));
    if(old){
      console.log('PASS baseline: manual course switch retained first course learner in URL and outgoing synthetic radar request');
      return;
    }
    await teacher.getByText('Synthetic Second Learner',{exact:true}).first().waitFor();
    await teacher.locator('.ui-pill--select').filter({hasText:/^请选择学生$/}).waitFor();
    assert.ok(requests.filter(r=>r.course==='20').every(r=>r.student===null));
    stage='select second course learner and reselect the same course';
    const chosen=req('20','2995','insights');
    await teacher.getByRole('button',{name:'选为分析对象',exact:true}).first().click();
    await chosen;
    await teacher.waitForURL(u=>u.searchParams.get('studentId')==='2995');
    await choose('Second analytics fixture');
    assert.equal(new URL(teacher.url()).searchParams.get('studentId'),'2995');
    stage='open an explicit course-and-student deep link';
    const linked=req('7','2001','insights');
    await teacher.goto(origin+'/teacher/analytics?courseId=7&studentId=2001',{waitUntil:'domcontentloaded'});
    await linked;
    await teacher.getByRole('button',{name:'已选为分析对象',exact:true}).first().waitFor();
    assert.equal(new URL(teacher.url()).searchParams.get('studentId'),'2001');
    console.log('PASS candidate: manual course switch cleared old learner; same-course choice and valid deep link stayed selected');
    return;
  }

  if (process.argv.includes('--analytics-compare-assignments')) {
    const baseline=process.argv.includes('--assignment-baseline');
    const teacher=await login('teacher',9,'/teacher/dashboard');
    const match=(u,p)=>u.origin===origin&&u.pathname===p;
    const isAssignments=(u,id)=>match(u,'/api/assignments')&&u.searchParams.get('courseId')===String(id)&&u.searchParams.get('size')==='1000';
    const uiA=teacher.getByText('A（该生作业集）',{exact:true}).locator('..').getByRole('button').first();
    const option=name=>teacher.locator('.ui-popover-menu label').filter({hasText:name});
    const oldLabel='Synthetic full app run', recentLabel='Second course assignment';
    const chooses=async name=>{
      await teacher.locator('.ui-pill--select').first().click();
      await teacher.getByRole('button',{name,exact:true}).last().click();
    };
    const send=(route,data)=>route.fulfill({status:200,json:{code:200,data}});
    await teacher.route(u=>match(u,'/api/teachers/ability/radar'),route=>send(route,{dimensions:[]}));
    await teacher.route(u=>match(u,'/api/teachers/ability/radar/compare'),route=>send(route,{dimensions:[]}));
    await teacher.route(u=>match(u,'/api/teachers/ability/dimension-insights'),route=>send(route,{items:[]}));
    await teacher.route(u=>u.origin===origin&&/\/api\/teachers\/analytics\/course\/(7|20)\/students$/.test(u.pathname),route=>
      send(route,{total:1,items:[{studentId:new URL(route.request().url()).pathname.includes('/20/')?2995:2001,studentName:'Synthetic Compare Learner',dimensionScores:{},radarClassification:'D',radarArea:0}]}));
    const made=[];
    teacher.on('request',r=>{const u=new URL(r.url());if(isAssignments(u,7)||isAssignments(u,20))made.push(Number(u.searchParams.get('courseId')));});
    stage='start compare in first course and hold real assignments';
    await teacher.goto(origin+'/teacher/analytics?courseId=7',{waitUntil:'domcontentloaded'});
    const toggle=teacher.locator('button[aria-pressed].glass-interactive').first();
    let release,ready;
    const gate=new Promise(r=>release=r), reached=new Promise(r=>ready=r);
    const pause=async route=>{
      const real=await route.fetch({timeout:15000});
      ready();
      await gate;
      await route.fulfill({response:real});
    };
    const earlier=u=>isAssignments(u,7);
    await teacher.route(earlier,pause);
    try {
      const held=teacher.waitForResponse(r=>isAssignments(new URL(r.url()),7));
      await toggle.click();
      await Promise.race([reached,new Promise((_,reject)=>{
        const t=setTimeout(()=>reject(Error('First course assignment request did not arrive')),15000);t.unref();
      })]);
      if (!baseline) {
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-pressed'),'false');
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-pressed'),'true');
      }
      stage='switch to second course and show second assignment';
      const latest=teacher.waitForResponse(r=>isAssignments(new URL(r.url()),20));
      await chooses('Second analytics fixture');
      await good(await latest);
      await uiA.click();
      await option(recentLabel).waitFor();
      release();
      await good(await held);
      if (baseline) {
        await option(oldLabel).waitFor();
        assert.equal(await option(recentLabel).count(),0);
        console.log('PASS baseline: first course assignment replaced the second course options');
        return;
      }
      await teacher.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      assert.equal(await option(oldLabel).count(),0);
      await option(recentLabel).waitFor();
      await option(recentLabel).click();
      await uiA.locator('.ui-chip').getByText(recentLabel,{exact:true}).waitFor();
      await teacher.keyboard.press('Escape');
      stage='select same enrolled student, verify A-set and clear it on course switch';
      const compareBody=(courseId)=>teacher.waitForRequest(r=>match(new URL(r.url()),'/api/teachers/ability/radar/compare')&&Number(r.postDataJSON().courseId)===courseId);
      const current=compareBody(20);
      await teacher.getByRole('button',{name:'选为分析对象',exact:true}).first().click();
      const body=(await current).postDataJSON();
      assert.deepEqual(body.assignmentIdsA.map(Number),[2010]);
      assert.equal(Number(body.studentId),2995);
      const after=compareBody(7);
      await chooses('Synthetic test course');
      await teacher.getByRole('button',{name:'选为分析对象',exact:true}).first().click();
      const fresh=(await after).postDataJSON();
      assert.equal(Number(fresh.studentId),2001);
      assert.equal(fresh.assignmentIdsA,undefined);
      assert.equal(fresh.assignmentIdsB,undefined);
      assert.equal(await uiA.locator('.ui-chip').count(),0);
      await uiA.click();
      await option(oldLabel).waitFor();
      assert.equal(await option(recentLabel).count(),0);
      assert.deepEqual(made,[7,20]);
      console.log('PASS candidate: real course options stayed current; old A/B assignment IDs cleared; return reused course cache');
    } finally {
      release();
      await teacher.unroute(earlier,pause);
    }
    return;
  }

  if (process.argv.includes('--teacher-course-switch')) {
    const teacher = await login('teacher',9,'/teacher/dashboard');
    const old = process.argv.includes('--teacher-switch-baseline');
    const older = 'Synthetic test course', newer = 'Empty overview fixture';
    const card = teacher.getByText('总学生数',{exact:true}).locator('../../..');
    const num = n => card.getByText(String(n),{exact:true});
    const paths = id => ['/api/teachers/analytics/course/'+id, '/api/teachers/analytics/class-performance/'+id];
    async function choose(label) {
      await teacher.locator('.ui-pill--select').first().click();
      await teacher.getByRole('button',{name:label,exact:true}).last().click();
    }
    await card.waitFor();
    await choose(newer);
    await num(0).waitFor();
    stage = 'hold both real responses of an earlier teacher course';
    let release, reached;
    const gate = new Promise(r=>{release=r});
    const ready = new Promise(r=>{reached=r});
    const olderPaths = paths(7), newerPaths = paths(19);
    const slow = u=>u.origin===origin && olderPaths.includes(u.pathname);
    const seen = new Set();
    const pause = async route => {
      const actual = await route.fetch({timeout:15000});
      assert.equal(actual.status(),200);
      seen.add(new URL(route.request().url()).pathname);
      if (seen.size===2) reached(true);
      await gate;
      await route.fulfill({response:actual});
    };
    await teacher.route(slow,pause);
    try {
      const held = olderPaths.map(p=>teacher.waitForResponse(r=>is(r,'GET',p)));
      await choose(older);
      const timer=setTimeout(()=>reached(false),20000);
      try { assert.equal(await ready,true); } finally { clearTimeout(timer); }
      const latest = newerPaths.map(p=>teacher.waitForResponse(r=>is(r,'GET',p)));
      await choose(newer);
      const latestData = await Promise.all(latest.map(async r=>good(await r)));
      assert.deepEqual(latestData.map(x=>[x.course.id,x.totalStudents]),[[19,0],[19,0]]);
      await num(0).waitFor();
      stage = 'release the older teacher response pair after newer course has rendered';
      release();
      const heldData = await Promise.all(held.map(async r=>good(await r)));
      assert.deepEqual(heldData.map(x=>[x.course.id,x.totalStudents]),[[7,11],[7,11]]);
      if (old) {
        await num(11).waitFor();
      } else {
        await teacher.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        await num(0).waitFor();
        assert.equal(await num(11).count(),0);
      }
      assert.equal(await teacher.locator('.ui-pill--select').first().innerText(),newer);
      console.log('PASS teacher dashboard rapid course switch '+(old?'baseline displayed stale 11':'candidate kept current 0'));
    } finally {
      release();
      await teacher.unroute(slow,pause);
    }
    return;
  }
  if (process.argv.includes('--report-only')) {
    await verifyBrowserReport(await login('teacher',9));
    return;
  }
  const student=await login('student',2001);
  const teacher=await login('teacher',9,'/teacher/assignments/1058/submissions');
  stage='open the existing published attempt from the teacher submission list';
  await teacher.getByRole('button', {name:'评分', exact:true}).click();
  const gradeRoute=`/teacher/assignments/1058/submissions/${submissionId}/grade`;
  await teacher.waitForURL(u=>u.pathname===gradeRoute);
  await teacher.getByText('Synthetic ordinary student submission',{exact:true}).waitFor();
  stage='teacher opens the return dialog and selects a future date';
  await teacher.getByRole('button',{name:'打回重做',exact:true}).click();
  const modal=teacher.locator('.modal-shell').filter({has:teacher.getByRole('heading',{name:'打回重做',exact:true})});
  await modal.locator('textarea').fill('Please include a second observation.');
  await modal.getByRole('button',{name:/选择日期时间/}).click();
  const picker=teacher.locator('.popover-glass').filter({has:teacher.locator('.btn-confirm')});
  await picker.getByRole('button',{name:'›',exact:true}).waitFor();
  await picker.getByRole('button',{name:'›',exact:true}).click({timeout:8000});
  await picker.getByRole('button',{name:'15',exact:true}).and(picker.locator('button.day-btn')).click({timeout:8000});
  await picker.locator('.btn-confirm').click({timeout:8000});
  const [returned]=await Promise.all([teacher.waitForResponse(r=>is(r,'POST',`/api/grades/${gradeId}/return`)),modal.getByRole('button',{name:'确定',exact:true}).click()]);
  await good(returned);
  console.log('PASS teacher picked next-month deadline and returned attempt through UI');
  stage='render student assignment';
  const entry=origin+'/student/assignments/1058/submit';
  await student.goto(entry,{waitUntil:'domcontentloaded'});
  await student.getByRole('heading',{name:'Synthetic full app run',exact:true}).waitFor();
  await student.getByText('已退回',{exact:true}).first().waitFor();
  stage='upload and submit via student UI';
  await student.getByText('fixture.txt',{exact:true}).first().waitFor();
  const uploaded=student.waitForResponse(r=>is(r,'POST','/api/files/upload'));
  await student.locator('input[type=file]').first().setInputFiles({name:filename,mimeType:'text/plain',buffer:file});
  const fi=await good(await uploaded);
  await student.getByText(filename,{exact:true}).first().waitFor();
  const input=student.getByPlaceholder('在此输入您的作业内容...');
  await input.fill(answer);
  assert.equal(await input.inputValue(),answer);
  console.log('Browser attachment stored and text filled after initial queries');
  const submit=student.getByRole('button',{name:'提交作业',exact:true});
  await submit.waitFor();
  await student.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='提交作业'&&!b.disabled)).catch(async e=>{console.error('submit DOM',await submit.evaluate(b=>({disabled:b.disabled,text:b.textContent.trim(),textarea:document.querySelector('textarea')?.value?.length})));throw e;});
  console.log('Student submit action is enabled');
  const [saved]=await Promise.all([student.waitForResponse(r=>is(r,'POST','/api/assignments/1058/submit')),activate(submit)]);
  const submission=await good(saved);
  assert.equal(submission.content,answer);
  assert.equal(submission.studentId,2001);
  assert.equal(submission.id,submissionId); assert.equal(submission.submissionCount,2); assert.ok(fi.id>0);
  assert.equal(String(submission.status).toLowerCase(),'submitted');
  await student.getByText('已提交',{exact:true}).first().waitFor();
  console.log('PASS browser upload, submit and submitted status');
  stage='reload the grading view after resubmission';
  await teacher.bringToFront();
  const [teacherRead]=await Promise.all([teacher.waitForResponse(r=>is(r,'GET',`/api/submissions/${submissionId}`)),
    teacher.reload({waitUntil:'domcontentloaded'})]);
  const serverSubmission=await good(teacherRead);
  assert.equal(serverSubmission.status,'submitted');
  assert.equal(serverSubmission.content,answer);
  console.log('PASS teacher API confirms revised content and submitted state');
  await teacher.waitForURL(u=>u.pathname===gradeRoute);
  stage='render teacher grading page after resubmission';
  await teacher.getByText(answer,{exact:true}).waitFor();
  // This is an additive revision: the student retained fixture.txt as the
  // first attachment. The single-file card shows it; export must include both.
  assert.equal(serverSubmission.fileName,'fixture.txt');
  stage='download the original file from the grading card';
  const originalName='fixture.txt', original=Buffer.from('Synthetic only: full candidate attachment bytes\n');
  const row=teacher.getByText(originalName,{exact:true}).first().locator('../../..');
  const [savedFile]=await Promise.all([teacher.waitForEvent('download'),activate(row.getByRole('button').last())]);
  assert.equal(savedFile.suggestedFilename(),originalName);
  assert.deepEqual(await fs.readFile(await savedFile.path()),original);
  console.log('PASS grader downloaded the displayed original file from its card');
  stage='export the marked submission with both attachments';
  const [savedZip]=await Promise.all([teacher.waitForEvent('download'),teacher.getByRole('button',{name:'导出提交',exact:true}).click()]);
  assert.equal(savedZip.suggestedFilename(),`submission_${submissionId}.zip`);
  const zipEntries=JSON.parse(execFileSync('python3',['-c',
    'import base64,json,sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as z:\n print(json.dumps([[i.filename,base64.b64encode(z.read(i)).decode()] for i in z.infolist() if not i.is_dir()]))',
    await savedZip.path()],{encoding:'utf8',timeout:5000}));
  for (const [name,expected] of [[originalName,original],[filename,file],['submission.txt',Buffer.from(answer)]]) {
    const matches=zipEntries.filter(([entry])=>entry.split('/').at(-1)===name);
    assert.equal(matches.length,1,name);
    assert.deepEqual(Buffer.from(matches[0][1],'base64'),expected);
  }
  console.log('PASS grader ZIP includes exact revised text and both original and added files');
  stage='grade and publish via teacher UI';
  await teacher.locator('form input[type=number]').first().fill('89');
  await teacher.getByPlaceholder('请提供详细的反馈意见，帮助学生改进...').fill(feedback);
  const gradeButton=teacher.getByRole('button',{name:'提交评分',exact:true});
  await gradeButton.waitFor();
  await teacher.waitForFunction(()=>[...document.querySelectorAll('form button[type=submit]')].some(b=>b.textContent.trim()==='提交评分'&&!b.disabled));
  const [published]=await Promise.all([teacher.waitForResponse(r=>is(r,'POST',`/api/grades/${gradeId}/publish`)),activate(gradeButton)]);
  await good(published);
  console.log('PASS real grade published from teacher page');
  stage='student reads published score and feedback';
  await student.bringToFront();
  await student.goto(entry,{waitUntil:'domcontentloaded'});
  await student.getByText(feedback,{exact:true}).waitFor();
  await student.getByText('89.0',{exact:true}).first().waitFor();
  console.log('PASS student sees 89.0 and exact published feedback');

  if (process.argv.includes('--course-card')) {
    const courseUrl = origin + '/student/courses';
    const title = 'Synthetic browser course';
    const store = student.locator('.modal-shell').filter({has:student.getByRole('heading',{name:'课程商店',exact:true})});
    const listing = store.locator('.course-store-card').filter({has:student.getByRole('heading',{name:title,exact:true})});
    const card = student.locator('.overflow-hidden.cursor-pointer.group.rounded-2xl')
      .filter({has:student.getByRole('heading',{name:title,exact:true})});
    const browse = () => student.getByRole('button',{name:'浏览课程',exact:true}).click();
    const close = () => store.locator('.modal-footer-glass').getByRole('button',{name:'关闭',exact:true}).click();
    stage='enroll in a synthetic course through the catalog';
    await student.goto(courseUrl,{waitUntil:'domcontentloaded'});
    await browse();
    const [enrolled] = await Promise.all([student.waitForResponse(r=>is(r,'POST','/api/courses/8/enroll')),
      listing.getByRole('button',{name:'加入课程',exact:true}).click()]);
    await good(enrolled);
    await listing.getByRole('button',{name:'退课',exact:true}).waitFor();
    await close();
    await card.getByText('0%',{exact:true}).waitFor();
    console.log('PASS student enrolls in catalog and observes the zero-progress card');

    // Explicit undo isn't exposed as a current frontend control. Exercise the
    // existing student API using this real login, then read the genuine Vue card.
    async function progressAction(id, action) {
      assert([8101,8102].includes(id) && ['complete','incomplete'].includes(action));
      const result = await student.evaluate(async ({id, action})=>{
        const token = localStorage.getItem('token');
        if(!token) throw new Error('Expected the active synthetic student session');
        const reply = await fetch('/api/students/lessons/'+id+'/'+action,{
          method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'
        });
        const body = await reply.json();
        return [reply.status, body.code];
      }, {id,action});
      assert.deepEqual(result,[200,200]);
    }
    stage='render latest complete/undo values in the enrolled course card';
    await progressAction(8101,'complete');
    await progressAction(8102,'complete');
    const [ownPage] = await Promise.all([
      student.waitForResponse(r=>is(r,'GET','/api/students/my-courses/paged') && new URL(r.url()).searchParams.get('size')==='12'),
      student.reload({waitUntil:'domcontentloaded'})
    ]);
    const ownRows = (await good(ownPage)).items;
    assert.deepEqual(Object.fromEntries(ownRows.map(r=>[r.id,r.difficulty])), {'7':'beginner','8':'advanced'});
    await card.getByText('100%',{exact:true}).waitFor();
    const courseTitles = student.locator('main .cursor-pointer.group.rounded-2xl h3');
    async function sortAndCheck(from, to, expected) {
      await student.getByRole('main').getByRole('button',{name:from,exact:true}).click();
      await student.locator('.ui-popover-menu').getByRole('button',{name:to,exact:true}).click();
      await student.getByRole('main').getByRole('button',{name:to,exact:true}).waitFor();
      assert.deepEqual(await courseTitles.allTextContents(), expected);
    }
    await sortAndCheck('默认','难度从低到高',['Synthetic test course',title]);
    await sortAndCheck('难度从低到高','难度从高到低',[title,'Synthetic test course']);
    console.log('PASS same enrolled page projects real course difficulties and both student sort directions');
    await progressAction(8101,'incomplete');
    await student.reload({waitUntil:'domcontentloaded'});
    await card.getByText('50%',{exact:true}).waitFor();
    console.log('PASS genuine Vue course card renders 100% then 50% after normal student API undo');

    stage='withdraw from the same enrolled course through the catalog';
    await browse();
    student.once('dialog',dialog=>dialog.accept());
    const [withdrawn] = await Promise.all([student.waitForResponse(r=>is(r,'DELETE','/api/courses/8/enroll')),
      listing.getByRole('button',{name:'退课',exact:true}).click()]);
    await good(withdrawn);
    await listing.getByRole('button',{name:'加入课程',exact:true}).waitFor();
    await close();
    await card.waitFor({state:'detached'});
    console.log('PASS browser withdrawal removes the course card');
  }
  const materialsFlag = process.argv.indexOf('--lesson-materials');
  if (materialsFlag !== -1) {
    stage = 'open restored lesson as its enrolled student';
    const [pdfId, textId] = process.argv.slice(materialsFlag + 1, materialsFlag + 3).map(Number);
    assert.ok([pdfId, textId].every(id => Number.isSafeInteger(id) && id > 0) && pdfId !== textId);
    const lessonUrl = origin + '/student/lessons/7001';
    const pdfPath = `/api/files/${pdfId}/preview`;
    const pdf = student.waitForResponse(r => is(r, 'GET', pdfPath));
    await student.goto(lessonUrl, {waitUntil:'domcontentloaded'});
    const preview = await pdf;
    assert.equal(preview.status(), 200);
    assert.match(await preview.headerValue('content-type') ?? '', /^application\/pdf\b/);
    assert.match(await preview.headerValue('content-disposition') ?? '', /^inline\b/);
    await student.locator(`iframe[src^="${pdfPath}"]`).waitFor();
    stage = 'save the linked text notes through the browser';
    const link = student.locator('a[download="fixture-lesson-notes.txt"]');
    const [download] = await Promise.all([student.waitForEvent('download'), link.click()]);
    assert.equal(download.suggestedFilename(), 'fixture-lesson-notes.txt');
    assert.deepEqual(await fs.readFile(await download.path()),
      Buffer.from('Synthetic lesson notes; download bytes match before and after restore.\n'));
    console.log('PASS restored lesson Vue PDF iframe fetched inline bytes and real link downloaded exact text notes');
  }
  console.log(`BROWSER_FILE_ID=${Number(fi.id)}`);
})().catch(error=>{
  process.exitCode=1; console.error('FAIL stage:',stage,error.stack);
  console.error(JSON.stringify(observed.slice(-35)));
}).finally(async()=>{
  for(const c of contexts)await c.close().catch(()=>{});
  if(browser)await browser.close().catch(()=>{});
  server.closeIdleConnections();server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
});
