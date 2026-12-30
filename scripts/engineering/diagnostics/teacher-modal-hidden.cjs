// Read-only diagnostics: real compiled course/assignment forms, synthetic GETs, no submits.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [distArg,mode,report]=process.argv.slice(2),dist=path.resolve(distArg),origin='http://127.0.0.1:39232';assert(['before','after'].includes(mode)&&report)
const sizes=[[1440,900],[1280,800],[1920,1080],[390,844]]
;(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
try{const out={};for(const theme of ['light','dark'])for(const view of ['courses']){
 const key=theme+'/'+view,p=await b.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',colorScheme:theme,reducedMotion:'reduce'}),reads=[],writes=[],errors=[];p.setDefaultTimeout(15000)
 try{await p.addInitScript(theme=>{localStorage.setItem('locale','en-US');localStorage.setItem('darkMode',String(theme==='dark'));localStorage.setItem('themeName',theme);localStorage.setItem('token','fixture');localStorage.setItem('backgroundLight','none');localStorage.setItem('backgroundDark','none');window.EventSource=class{addEventListener(){}close(){}}},theme)
 p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close());await p.route('**/*',r=>{const q=r.request(),u=new URL(q.url()),k=u.pathname;if(q.method()!=='GET'){writes.push(q.method()+' '+k);return r.abort()}if(u.origin!==origin)return r.abort()
  if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
  reads.push(k);const data=k==='/api/users/profile'?{id:12,role:'TEACHER',username:'Fixture Teacher'}:k==='/api/courses'?{items:[{title:'Fixture course',id:1,teacherId:12,status:'published'}],total:1,size:10,page:1,totalPages:1}:k.includes('assignments')?{items:[],total:0,page:1,size:10,totalPages:0}:/unread.*count/i.test(k)?0:[]
  return r.fulfill({json:{code:200,data}})})
 await p.goto(origin+'/teacher/'+view,{waitUntil:'domcontentloaded'});await p.getByRole('button',{name:'Hide Dock',exact:true}).click();await p.getByRole('button',{name:'Show Dock',exact:true}).waitFor();const name=view==='courses'?'Create Course':'Create Assignment';await p.getByRole('button',{name,exact:true}).first().click();const footer=p.locator('.modal-footer-glass');await footer.waitFor();assert.equal(await p.locator('html').getAttribute('data-theme'),theme)
 const buttons=footer.getByRole('button');assert.equal(await buttons.count(),2);await p.waitForFunction(()=>[...document.querySelectorAll('.modal-footer-glass button')].every(e=>!e.disabled))
 const rows={}
 for(const [width,height] of sizes){await p.setViewportSize({width,height});await p.evaluate(()=>window.scrollTo(0,0));await p.waitForTimeout(250);await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const cells=await buttons.evaluateAll(bs=>bs.map(e=>{const rect=e.getBoundingClientRect(),results=[];for(const yf of [.25,.5,.75])for(const xf of [.2,.5,.8]){const x=rect.left+rect.width*xf,y=rect.top+rect.height*yf,hit=document.elementFromPoint(x,y);results.push(e.contains(hit)?'self':hit?.closest('.dock-container,.dock-items,.dock-item,.dock')?'dock':hit?.tagName||'outside')}return {button:e.innerText,center:results[4],self:results.filter(x=>x==='self').length,all:results.join(',')}}))
  rows[width+'x'+height]=cells;console.log(JSON.stringify({mode,theme,view,width,height,cells}))
 }
 // Existing normal user option, not a code/DOM fix: with dock hidden does the actual pointer work?
 await p.setViewportSize({width:1440,height:900});await p.waitForTimeout(250);
 const selects=p.locator('#courseForm button.ui-pill--select');await selects.nth(0).click();const category=p.locator('.ui-popover-menu').getByRole('button',{name:'Engineering',exact:true});await category.click();assert.match(await selects.nth(0).innerText(),/Engineering/);
 await selects.nth(1).click();const calendar=p.locator('.popover-glass').filter({has:p.locator('.day-btn')});await calendar.waitFor();await calendar.locator('.day-btn').nth(12).click();await calendar.waitFor({state:'hidden'});
 await footer.getByRole('button',{name:'Cancel',exact:true}).click();await footer.waitFor({state:'hidden'});await p.getByRole('button',{name:'Show Dock',exact:true}).waitFor();await p.getByRole('button',{name:'Show Dock',exact:true}).click();await p.getByRole('button',{name:'Hide Dock',exact:true}).waitFor();
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);out[key]=rows
 }finally{await p.close()}
}if(mode==='before')fs.writeFileSync(report,JSON.stringify(out));else assert.deepEqual(out,JSON.parse(fs.readFileSync(report,'utf8')));console.log('PASS stock hidden dock, category/date/cancel/restoration, no form submits')}
finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
