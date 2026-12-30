// A hard reload on the English admin course is an actual, supported entry point.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode,compare]=process.argv.slice(2),dist=path.resolve(bundle),after=mode==='after',origin='http://127.0.0.1:39239'
assert(['before','after'].includes(mode)&&compare)
const hf=s=>crypto.createHash('sha256').update(s).digest('hex')
const keys=['admin.courses.dateRange','admin.courses.cover','admin.courses.kpi.lessons','admin.courses.kpi.reports']
const zh=['起止日期','封面','节次','报告']
async function run(browser,initial){
 const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:920}})
 try{
  const reads=[],writes=[],errors=[],foreign=[],assets=new Set()
  p.on('pageerror',e=>errors.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  await p.addInitScript(v=>{localStorage.setItem('locale',v);localStorage.setItem('token','synthetic');window.EventSource=class{addEventListener(){}close(){}}},initial)
  await p.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url()),k=u.pathname
   if(u.origin!==origin){foreign.push(u.origin);return r.abort()}
   if(req.method()!=='GET'){writes.push(req.method()+k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');assert(f.startsWith(dist+path.sep));if(/\.(js|css)$/.test(k))assets.add(k);return fs.existsSync(f)?r.fulfill({path:f}):r.abort()}
   reads.push(k);const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture title',description:'Fixture description',requireEnrollKey:true},activeEnrollments:4})
   if(k==='/api/teachers/analytics/course/51/students')return ok({items:[],total:0,totalPages:1})
   if(k==='/api/teachers/analytics/course/51')return ok({totalStudents:0,totalAssignments:0})
   if(k.includes('ability-reports')||k.includes('/admin/courses')||k.includes('lesson-notes'))return ok({items:[],total:0,totalPages:1})
   return ok(/unread.*count/i.test(k)?0:[])
  })
  await p.goto(origin+'/admin/courses/51',{waitUntil:'networkidle'})
  await p.getByText('Fixture description',{exact:true}).waitFor()
  const main=p.getByRole('main'),lang=p.locator('button[title="Language"],button[title="语言"]').filter({visible:true}).first()
  async function inspect(code,raw){
   await p.waitForFunction(code=>localStorage.getItem('locale')===code,code)
   await lang.waitFor()
   assert.equal((await lang.innerText()).trim(),code==='en-US'?'EN':'中文')
   for(let i=0;i<keys.length;i++){
    await main.getByText(raw?keys[i]:zh[i],{exact:true}).first().waitFor({timeout:6000})
    assert.equal(await main.getByText(raw?zh[i]:keys[i],{exact:true}).count(),0)
   }
   return p.evaluate(({keys,code})=>{
    const app=document.querySelector('#app').__vue_app__,c=Reflect.ownKeys(app._context.provides).map(k=>app._context.provides[k]).find(x=>x?.global?.getLocaleMessage).global
    const leaves=(obj,pre='',out={})=>{for(const [k,v] of Object.entries(obj)){const full=pre?pre+'.'+k:k;if(v&&typeof v==='object'&&!Array.isArray(v))leaves(v,full,out);else out[full]=v}return out}
    return {loaded:Object.keys(c.__loaded).filter(k=>c.__loaded[k]).sort(),labels:keys.map(k=>c.t(k)),existing:c.t('app.language.title'),unknown:c.t('absent.fixture.not.in.either.dictionary'),byLocale:Object.fromEntries(['en-US','en','zh-CN','zh'].map(l=>[l,leaves(c.getLocaleMessage(l))]))}
   },{keys,code})
  }
  async function pick(code){
   await lang.click();await p.getByRole('button',{name:code==='en-US'?/^English/:/^中文（简体）/}).click();return inspect(code,false)
  }
  const english=initial.startsWith('en'),cold=await inspect(english?'en-US':'zh-CN',!after&&english)
  const switched=await pick(english?'zh-CN':'en-US'),again=await pick(english?'en-US':'zh-CN')
  assert.equal(cold.existing,english?'Language':'语言')
  assert.equal(cold.unknown,'absent.fixture.not.in.either.dictionary')
  assert.deepEqual(cold.labels,(!after&&english)?keys:zh);assert.deepEqual(again.labels,zh)
  const expectedLoaded=english&&after?27:18;assert.equal(cold.loaded.length,expectedLoaded)
  assert.equal(again.loaded.length,36)
  assert.equal(await main.getByText('Fixture description',{exact:true}).count(),1)
  assert.equal(new URL(p.url()).pathname,'/admin/courses/51');assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(foreign,[])
  const identity=v=>hf(JSON.stringify(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))))
  const ids=Object.fromEntries(Object.entries(again.byLocale).map(([k,v])=>[k,identity(v)]))
  const missing=Object.keys(again.byLocale['zh-CN']).filter(k=>!(k in again.byLocale['en-US']))
  assert.equal(missing.length,51);assert.deepEqual(ids['en-US'],ids.en);assert.deepEqual(ids['zh-CN'],ids.zh)
  // Exercise vue-i18n's own resolution, including interpolation, rather than comparing raw JSON alone.
  const translated=async list=>p.evaluate(list=>{const t=document.querySelector('#app').__vue_app__.config.globalProperties.$t;return list.map(k=>t(k,{count:2,name:'fixture',time:'12:34',min:2,max:4}))},list)
  let fallbackDigest=null
  if(english){
   const warm=await translated(missing)
   assert(warm.every((v,i)=>v!==missing[i]));fallbackDigest=hf(JSON.stringify(warm))
   await p.reload({waitUntil:'networkidle'});await main.getByText('Fixture description',{exact:true}).waitFor()
   const fresh=await translated(missing)
   assert.deepEqual(fresh,after?warm:missing)
   await inspect('en-US',!after)
  }
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(foreign,[])
  const courseGets=reads.filter(k=>k==='/api/admin/courses/51').length
  assert.equal(courseGets,english?2:1);assert(reads.includes('/api/users/profile'))
  // Unread badges poll independently on a wall-clock interval; compare distinct read paths while
  // preserving every nonperiodic GET multiplicity across the same navigation/reload sequence.
  return {fallbackDigest,courseGets,nonPollReads:reads.filter(k=>k!=='/api/notifications/unread/count').sort(),reads:[...new Set(reads)].sort(),files:assets.size,coldRegistrations:cold.loaded.length,warmRegistrations:again.loaded.length,coldLabels:cold.labels,warmLabels:again.labels,ids,missing:missing.length}
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage']})
try{const prior=after?JSON.parse(fs.readFileSync(compare)):null,out={}
 for(const s of ['en','en-US','zh-CN','zh']){
  const v=await run(b,s);out[s]=v;console.log(mode,s,JSON.stringify(v))
  if(prior){assert.equal(v.fallbackDigest,prior[s].fallbackDigest);assert.deepEqual(v.warmLabels,prior[s].warmLabels);assert.deepEqual(v.coldLabels,prior[s].warmLabels);assert.deepEqual(v.reads,prior[s].reads);assert.deepEqual(v.nonPollReads,prior[s].nonPollReads);assert.deepEqual(v.ids,prior[s].ids);assert.equal(v.files,prior[s].files)}
 }
 if(!after)fs.writeFileSync(compare,JSON.stringify(out))
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
