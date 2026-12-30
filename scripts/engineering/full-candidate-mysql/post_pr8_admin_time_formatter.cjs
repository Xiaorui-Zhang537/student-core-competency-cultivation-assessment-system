// Exact compiled admin Tools screen; two browser time zones, only synthetic read-only responses.
const assert=require('node:assert/strict'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const [bundle,mode]=process.argv.slice(2),after=mode==='after',dist=path.resolve(bundle),origin='http://127.0.0.1:49121'
assert(['before','after'].includes(mode))
const stamps=(n,shift)=>Array.from({length:n-2},(_,i)=>new Date(Date.UTC(2026,11,1+i,shift+i,23)).toISOString()).concat(['fixture-unknown',null])
const tDates=stamps(16,0),aDates=stamps(14,8),mDates=stamps(9,13)
const datesField=(d,i)=>d?(i%2===0?{updatedAt:d,createdAt:'2020-01-01'}:{createdAt:d}):{}
const tickets=tDates.map((d,i)=>({id:i+41,title:'Ticket fixture '+i,username:'Fixture',status:'open',priority:'normal',channel:'support',...datesField(d,i),...(d&&i%3===0?{lastReplyAt:d,updatedAt:'2020-01-01'}:{})}))
const articles=aDates.map((d,i)=>({id:i+91,title:'Article fixture '+i,slug:'fixture-'+i,categoryId:7,published:true,contentMd:'Fixture',...datesField(d,i)}))
const detail=id=>({ticket:tickets.find(t=>t.id===id),messages:mDates.map((d,i)=>({id:id*100+i,senderSide:'user',content:'Message fixture '+id+':'+i,createdAt:d}))})
async function run(b,zone,initial){
 const p=await b.newPage({timezoneId:zone,serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:960}})
 p.setDefaultTimeout(45000);const gets=[],faults=[],writes=[],foreign=[]
 try{
  await p.addInitScript(locale=>{
   localStorage.setItem('locale',locale);localStorage.setItem('token','synthetic');window.EventSource=class{addEventListener(){}close(){}}
   const Native=Intl.DateTimeFormat;window.work=[]
   window.nativeLabel=(s,l)=>!s?'-':isNaN(new Date(s).getTime())?s:new Native(l,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:l!=='zh-CN'}).format(new Date(s))
   Intl.DateTimeFormat=new Proxy(Native,{construct(C,args){
    const o=args[1];if(o&&Object.keys(o).length===6&&o.year==='numeric'&&o.month==='2-digit'&&o.day==='2-digit'&&o.hour==='2-digit'&&o.minute==='2-digit'&&typeof o.hour12==='boolean')window.work.push(args[0])
    return Reflect.construct(C,args)
   }})
  },initial)
  p.on('pageerror',e=>faults.push(e.message));await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',r=>{
   const u=new URL(r.request().url()),k=u.pathname
   if(u.origin!==origin){foreign.push(u.origin);return r.abort()}
   if(r.request().method()!=='GET'){writes.push(k);return r.abort()}
   if(!k.startsWith('/api/')){const f=path.resolve(dist,path.extname(k)?'.'+k:'index.html');return f.startsWith(dist+path.sep)?r.fulfill({path:f}):r.abort()}
   const ok=data=>r.fulfill({json:{code:200,data}})
   if(k==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
   if(k==='/api/admin/help/tickets'){gets.push(k);return ok({items:tickets,total:tickets.length})}
   if(/^\/api\/admin\/help\/tickets\/\d+$/.test(k)){gets.push(k);return ok(detail(Number(k.split('/').pop())))}
   if(k==='/api/admin/help/articles'){gets.push(k);return ok(articles)}
   if(k==='/api/help/categories'){gets.push(k);return ok([{id:7,name:'Fixture'}])}
   return ok(k.includes('unread')?0:[])
  })
  const press=async loc=>{await loc.waitFor({state:'visible'});await loc.evaluate(el=>el.click())}
  const verify=async(l,id)=>{
    await p.getByText('Message fixture '+id+':8',{exact:true}).waitFor()
    await p.waitForFunction(({l,tDates,aDates,mDates})=>{
      const read=(selector,match,ancestor)=>[...document.querySelectorAll('main '+selector)].filter(el=>el.textContent.trim().startsWith(match)).map(el=>{
       const group=ancestor==='button'?el.closest('button'):ancestor==='article'?el.parentElement.parentElement:el.parentElement
       return [...group.querySelectorAll('span.text-base-content.ml-1')].at(-1)?.textContent
      })
      const actual=[read('button div.font-medium.truncate','Ticket fixture','button'),read('div.font-semibold.break-all','Article fixture','article'),read('div.whitespace-pre-line','Message fixture','message')]
      const expected=[tDates,aDates,mDates].map(group=>group.map(d=>window.nativeLabel(d,l)))
      return JSON.stringify(actual)===JSON.stringify(expected)
    },{l,tDates,aDates,mDates})
    return p.evaluate(l=>window.work.filter(x=>x===l).length,l)
  }
  await p.goto(origin+'/admin/tools',{waitUntil:'networkidle'})
  const first=await verify(initial,41),next=initial==='en-US'?'zh-CN':'en-US'
  await press(p.getByRole('button',{name:initial==='en-US'?'EN':'中文',exact:true}).first())
  await press(p.getByRole('button',{name:next==='en-US'?'English':'中文（简体）',exact:true}))
  const switched=await verify(next,41)
  await press(p.getByRole('button').filter({hasText:'Ticket fixture 1'}).filter({has:p.getByText('Ticket fixture 1',{exact:true})}).first())
  const reopened=await verify(next,42)
  if(after)assert.deepEqual([first,switched,reopened],[1,1,1])
  else{assert(first>=33);assert(switched>=33);assert(reopened>=switched+7)}
  assert.deepEqual(gets.slice().sort(),['/api/admin/help/articles','/api/admin/help/tickets','/api/admin/help/tickets/41','/api/admin/help/tickets/42','/api/help/categories'].sort())
  assert.deepEqual(faults,[]);assert.deepEqual(foreign,[]);assert.deepEqual(writes,[])
  console.log(JSON.stringify({mode,zone,initial,labelsPerPhase:39,first,switched,reopened,helpGETs:gets.length,writes:0,foreign:0,uncaught:0}))
 }finally{await p.close()}
}
;(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:JSON.parse(process.env.CHROMIUM_EXTRA_ARGS||'[]')});try{await run(b,'Asia/Hong_Kong','en-US');await run(b,'America/New_York','zh-CN')}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1})
