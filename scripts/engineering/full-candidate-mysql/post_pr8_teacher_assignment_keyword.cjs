// Actual compiled UI, with a synthetic read-only API backed by the checkout's keyword predicate in SQLite.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{DatabaseSync}=require('node:sqlite')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [distArg,mode,repo]=process.argv.slice(2),after=mode==='after',dist=path.resolve(distArg),origin='http://127.0.0.1:39033'
assert(['before','after'].includes(mode)&&repo)
const read=f=>fs.readFileSync(path.join(repo,'backend/src/main',f),'utf8')
const ctl=read('java/com/noncore/assessment/controller/AssignmentController.java'),svc=read('java/com/noncore/assessment/service/impl/AssignmentServiceImpl.java'),mapper=read('resources/mapper/AssignmentMapper.xml')
const handler=ctl.match(/public ResponseEntity<ApiResponse<PageResult<Assignment>>> getAssignments\(([\s\S]*?)return ResponseEntity\.ok/)[1]
assert.match(handler,/@RequestParam\(required = false\) String keyword\)\s*\{/);assert.doesNotMatch(handler,/\bsearch\b/)
assert.match(handler,/assignmentService\.getAssignments\(page, size, courseId, teacherId, status, keyword\)/)
assert.match(svc,/assignmentMapper\.selectAssignmentsWithPagination\(\s*courseId, teacherId, status, keyword\)/)
const select=mapper.match(/<select id="selectAssignmentsWithPagination"[\s\S]*?<\/select>/)[0]
const pred=key=>{const sql=select.match(new RegExp('<if test="'+key+' != null[^"]*">([\\s\\S]*?)</if>'))[1].trim();return sql.replaceAll('#{'+key+'}',':'+key)}
const db=new DatabaseSync(':memory:');db.function('CONCAT',{varargs:true},(...args)=>args.join(''));db.exec('CREATE TABLE assignments(id INTEGER, course_id TEXT, title TEXT, description TEXT, status TEXT, deleted INTEGER)')
const rows=[[1,'51','Orbit analysis','topic','draft'],[2,'51','Lab notes','Orbit feedback','published'],[3,'51','Course plan','no match','published'],[4,'52','Orbit B','second course','published'],[5,'51','已归档 & AI','研习','draft']]
for(const row of rows)db.prepare('INSERT INTO assignments VALUES (?,?,?,?,?,0)').run(...row)
const list=q=>{
  const bind={},clauses=[];for(const k of ['courseId','status','keyword'])if(q[k]){bind[k]=q[k];clauses.push(pred(k))}
  const all=db.prepare('SELECT a.id,a.title,a.description,a.status,a.course_id AS courseId FROM assignments a WHERE a.deleted=false '+clauses.join(' ')+' ORDER BY a.id').all(bind)
  const page=+q.page,size=+q.size;return {items:all.slice((page-1)*size,page*size).map(r=>({...r,dueDate:'2099-01-01'})),page,size,total:all.length,totalPages:Math.ceil(all.length/size)}
}
;(async()=>{
const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
try{const p=await b.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'}),calls=[],writes=[],errors=[]
p.setDefaultTimeout(15000)
await p.addInitScript(()=>{localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture');window.EventSource=class{addEventListener(){}close(){}}})
p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',ws=>ws.close())
await p.route('**/*',r=>{const req=r.request(),u=new URL(req.url()),k=u.pathname
 if(req.method()!=='GET'){writes.push(req.method()+k);return r.abort()}if(u.origin!==origin)return r.abort()
 if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
 const courses=[{id:'51',title:'Fixture A',teacherId:12},{id:'52',title:'Fixture B',teacherId:12}]
 const ok=data=>r.fulfill({json:{code:200,data}})
 if(k==='/api/assignments'){const q=Object.fromEntries(u.searchParams);calls.push(q);return ok(list(q))}
 if(k==='/api/courses')return ok({items:courses,total:2,page:1,size:100,totalPages:1})
 if(k.match(/^\/api\/courses\/(51|52)$/))return ok(courses.find(c=>k.endsWith('/'+c.id)))
 return ok(k==='/api/users/profile'?{id:12,role:'TEACHER',username:'Fixture Teacher'}:/unread.*count/i.test(k)?0:[])})
const root=p.locator('main'),cards=root.locator('h3.font-bold'),input=root.locator('input.search-field'),base={page:'1',size:'10',courseId:'51'}
async function shown(ids){await p.waitForFunction(expected=>JSON.stringify([...document.querySelectorAll('main h3.font-bold')].map(e=>e.innerText))===JSON.stringify(expected),ids.map(id=>rows.find(r=>r[0]===id)[2]));assert.deepEqual(await cards.allInnerTexts(),ids.map(id=>rows.find(r=>r[0]===id)[2]))}
async function check(action,q,ids){const n=calls.length,done=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/assignments');await action();await (await done).finished();await shown(ids);await p.waitForTimeout(380);assert.deepEqual(calls.slice(n),[q])}
const search=text=>text?{[after?'keyword':'search']:text}:{}
const fill=v=>()=>input.fill(v),choose=(n,label)=>async()=>{await root.locator('button.ui-pill--select').nth(n).click();await p.locator('.ui-popover-menu').getByRole('button',{name:label,exact:true}).click()}
await p.goto(origin+'/teacher/assignments',{waitUntil:'domcontentloaded'});await shown([1,2,3,5]);assert.deepEqual(calls,[base])
await check(fill('Orbit'),{...base,...search('Orbit')},after?[1,2]:[1,2,3,5])
await check(choose(1,'Published'),{...base,status:'published',...search('Orbit')},after?[2]:[2,3])
await check(choose(0,'Fixture B'),{...base,courseId:'52',status:'published',...search('Orbit')},[4])
await check(fill('unmatched'),{...base,courseId:'52',status:'published',...search('unmatched')},after?[]:[4]);if(after)await root.getByText('No assignments',{exact:true}).waitFor()
await check(fill(''),{...base,courseId:'52',status:'published'},[4])
await check(choose(0,'Fixture A'),{...base,status:'published'},[2,3])
await check(choose(1,'Draft'),{...base,status:'draft'},[1,5])
await check(fill('已归档 & AI'),{...base,status:'draft',...search('已归档 & AI')},after?[5]:[1,5])
assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);console.log('PASS',mode,JSON.stringify({calls,firstMatches:after?[1,2]:[1,2,3,5],descriptionOnlyPublished:after?[2]:[2,3],writes,errors}));await p.close()
}finally{await b.close();db.close()}})().catch(e=>{console.error(e);process.exitCode=1})
