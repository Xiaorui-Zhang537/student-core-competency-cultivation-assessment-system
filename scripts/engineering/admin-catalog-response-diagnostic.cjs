// node admin-catalog-response-diagnostic.cjs <dist> — isolated fixture; no live services.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const host='http://127.0.0.1:39839';
const dist=path.resolve(process.argv[2]);
const term='Synthetic test course';
const course={id:7,title:term,status:'published',teacherName:'Fixture teacher',studentCount:11,activeStudentCount:11,lessonCount:1,createdAt:'2026-01-01T00:00:00Z'};
const paged=(items=[],total=items.length)=>({items,total,page:1,size:20,totalPages:1});
const gate=()=>{let release;const wait=new Promise(r=>{release=r});return {release,wait}};
(async()=>{
 const binary=(await import(require.resolve('@sparticuz/chromium'))).default;
 const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
 const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
 page.setDefaultTimeout(12000);
 const initial=gate(), real=gate(), draftSeen=gate();
 let held=false;
 const observed=[];
 try {
  await page.addInitScript((origin)=>{if(location.origin!==origin)return;localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture-only');
  window.EventSource=class{addEventListener(){} close(){}}},host);
  await page.route('**/*',async route=>{
    const {origin,pathname,searchParams:s}=new URL(route.request().url());
    if(origin!==host)return route.abort();
    if(!pathname.startsWith('/api/')){const file=path.resolve(dist,path.extname(pathname)?'.'+pathname:'index.html');return file.startsWith(dist+path.sep)?route.fulfill({path:file}).catch(()=>route.abort()):route.abort();}
    const ok=data=>route.fulfill({json:{code:200,data}});
    if(pathname==='/api/users/profile')return ok({id:101,role:'ADMIN',username:'FixtureAdmin'});
    if(pathname==='/api/admin/courses'){
      const q=s.get('query'),size=s.get('size'),status=s.get('status');
      observed.push({q,size,status});
      if(!q&&size==='20'&&!held){held=true;await initial.wait;}
      if(q===term&&size==='20')await real.wait;
      if(q===term&&size==='1'){
        if(status==='draft'){await ok(paged([],0));draftSeen.release();return;}
        await draftSeen.wait;
      }
      const rows=status&&status!=='published'?[]:[course];return ok(paged(rows));
    }
    return ok(paged([]));
  });
  await page.goto(host+'/admin/courses',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>!!document.querySelector('input[placeholder="搜索"]'));
  const base=r=>{const u=new URL(r.url());return u.origin===host&&u.pathname==='/api/admin/courses'&&r.request().method()==='GET'&&u.searchParams.get('query')===term};
  const weak=page.waitForResponse(base);
  const strict=page.waitForResponse(r=>{const u=new URL(r.url());return base(r)&&u.searchParams.get('page')==='1'&&u.searchParams.get('size')==='20'&&!u.searchParams.get('status')});
  await page.getByPlaceholder('搜索',{exact:true}).fill(term);
  initial.release();
  const first=await weak;
  assert.equal(new URL(first.url()).searchParams.get('size'),'1');
  assert.equal(new URL(first.url()).searchParams.get('status'),'draft');
  assert.equal((await first.json()).data.total,0);
  real.release();
  const listing=await strict;
  const list=(await listing.json()).data;
  assert.equal(list.total,1);
  assert.equal(Number(list.items[0].id),7);
  await page.getByRole('row').filter({has:page.getByText(term,{exact:true})}).waitFor();
  console.log('PASS exact production bundle, ordinary admin search: weak captured draft KPI total=0; strict captured list total=1, ID=7, UI row visible',JSON.stringify(observed));
 } finally{initial.release();real.release();draftSeen.release();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
