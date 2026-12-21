// node admin-report-group-order.cjs FRONTEND_DIST before|after [--smoke] [--parse-baseline|--parse-once]
// Synthetic report-tab navigation; intercepts all network reads and rejects writes.
const assert = require('node:assert/strict')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist=path.resolve(process.argv[2]), before=process.argv[3]==='before', smoke=process.argv.includes('--smoke')
assert(['before','after'].includes(process.argv[3]))
const parseMode = process.argv.includes('--parse-once') ? 'once' : process.argv.includes('--parse-baseline') ? 'baseline' : ''
const origin='http://127.0.0.1:39631'
const dates=['invalid','2020-01-01T00:00:00Z','2021-01-01T00:00:00Z','2021-01-01T00:00:00Z','1970-01-01T00:00:00Z',undefined,'1969-12-31T00:00:00Z','invalid','2023-01-01T00:00:00Z','invalid']
const rows=Array.from({length:60},(_,i)=>{
  const k=i%10
  return {id:i+101,studentId:[1,2,1,1,1,1,3,3,4,4][k],assignmentId:[2,10,2,2,2,2,10,10,2,2][k],createdAt:dates[k],title:'Fixture report '+i}
})
// Expected display by hand: assignment 10 precedes 2; each list gives latest
// then descending history. Invalid, missing and epoch timestamps tie in input order.
const order=[[1],[7,6],[8,9],[2,3,0,4,5]]
function expected(pg,size,expanded){
  const first=(pg-1)*size, length=Math.min(size,60-first), out=[]
  const bucket=(indices)=>Array.from({length:length/10},(_,n)=>indices.map(i=>first+101+n*10+i)).flat()
  for (const [g,keys] of order.entries()){
    if(g===0||g===2){const isTen=g===0;out.push(['header',isTen?'Assignment 10':'Assignment 2',String(length/10*(isTen?3:7))])}
    const tied=g===3?[[2,3],[0,4,5]]:keys.map(k=>[k])
    const ids=tied.flatMap(bucket)
    for(const id of expanded?ids:ids.slice(0,1))out.push(['report',String(id)])
  }
  return out
}
async function main(){
  const exe=process.env.CHROMIUM_EXECUTABLE
  const bin=!exe && (await import(require.resolve('@sparticuz/chromium'))).default
  const browser=await chromium.launch(exe?{executablePath:exe,headless:true}:{executablePath:await bin.executablePath(),args:bin.args,headless:true})
  try{
    const p=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1280,height:900}})
    p.setDefaultTimeout(12000)
    const writes=[],errors=[],reads=[]
    await p.addInitScript((measureParses)=>{
      localStorage.setItem('locale','zh-CN');localStorage.setItem('token','fixture')
      window.EventSource=class{addEventListener(){}close(){}}
      window.reportSorts=[]
      // Only count parsing inside this synthetic report/group sort, not dates elsewhere in the app.
      let current=null
      if(measureParses){
        window.reportParseSorts=[]
        const parse=Date.parse
        Date.parse=(raw)=>{if(current)current.keys.push(raw);return parse(raw)}
      }
      const original=Array.prototype.sort
      Array.prototype.sort=function(compare){
        const isRows=String(this[0]?.title||'').startsWith('Fixture report ')
        const isGroups=measureParses && String(this[0]?.latest?.title||'').startsWith('Fixture report ')
        if(typeof compare!=='function'||(!isRows && !isGroups))return original.call(this,compare)
        const entry={length:this.length,comparisons:0}
        if(isRows)window.reportSorts.push(entry)
        const previous=current
        if(measureParses){
          current={kind:isRows?'rows':'groups',length:this.length,keys:[]}
          window.reportParseSorts.push(current)
        }
        try{return original.call(this,(a,b)=>{entry.comparisons++;return compare(a,b)})}
        finally{current=previous}
      }
    },Boolean(parseMode))
    p.on('pageerror',e=>errors.push(e.message))
    await p.routeWebSocket('**/*',ws=>ws.close())
    await p.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),key=u.pathname
      if(req.method()!=='GET'){writes.push(key);return route.abort()}
      if(u.origin!==origin)return route.abort()
      if(!key.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(key)?'.'+key:'index.html')
        return f.startsWith(dist+path.sep)?route.fulfill({path:f}).catch(()=>route.abort()):route.abort()
      }
      const ok=data=>route.fulfill({json:{code:200,data}})
      if(key==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
      if(key==='/api/admin/courses/51')return ok({course:{id:51,title:'Fixture course'},activeEnrollments:0})
      if(key==='/api/assignments')return ok({items:[{id:2,title:'Assignment 2'},{id:10,title:'Assignment 10'}]})
      if(key==='/api/admin/ability-reports'){
        const pg=Number(u.searchParams.get('page')),size=Number(u.searchParams.get('size'))
        assert.equal(u.searchParams.get('courseId'),'51')
        reads.push([pg,size])
        return ok({items:rows.slice((pg-1)*size,pg*size),total:60,totalPages:Math.ceil(60/size)})
      }
      return ok(/unread.*count/i.test(key)?0:[])
    })
    await p.goto(origin+'/admin/courses/51?tab=reports',{waitUntil:'domcontentloaded'})
    const table=p.locator('main table').last()
    const snapshot=()=>table.locator('tbody tr').evaluateAll(rs=>rs.map(r=>{
      const td=r.cells[0]
      return td.colSpan===6 ? ['header',td.querySelectorAll('span')[1].textContent.trim(),td.querySelectorAll('span')[2].textContent.match(/\d+/)[0]] : ['report',td.textContent.trim()]
    }))
    async function verify(pg,size){
      const e=expected(pg,size,false)
      await table.getByText(e[1][1],{exact:true}).first().waitFor()
      assert.deepEqual(await snapshot(),e)
      const expand=table.getByRole('button',{name:/查看历史/})
      while(await expand.count())await expand.first().click()
      assert.deepEqual(await snapshot(),expected(pg,size,true))
    }
    await verify(1,10)
    await p.locator('button.ui-pill--select').last().click()
    await p.locator('.ui-popover-menu').getByRole('button',{name:'50',exact:true}).click()
    await p.locator('.pg-current').waitFor()
    await p.waitForFunction(()=>window.reportSorts.some(e=>e.length===50))
    await verify(1,50)
    const measured=await p.evaluate(()=>window.reportSorts.slice(window.reportSorts.findLastIndex(e=>e.length===50)))
    assert.equal(measured.length,before?5:1)
    const extra=measured.slice(1)
    assert.equal(extra.reduce((n,e)=>n+e.length,0),before?50:0)
    assert.equal(extra.some(e=>e.comparisons>0),before)
    console.log('PASS 50 reports',JSON.stringify(measured))
    if(parseMode){
      const passes=await p.evaluate(()=>window.reportParseSorts.slice(window.reportParseSorts.findLastIndex(e=>e.kind==='rows' && e.length===50)))
      assert.deepEqual(passes.map(e=>e.kind),['rows','groups'])
      const keys=passes.flatMap(e=>e.keys), unique=[...new Set(dates.map(d=>String(d??'')))].sort()
      assert.deepEqual([...new Set(keys)].sort(),unique)
      if(parseMode==='once')assert.equal(keys.length,unique.length)
      else assert(keys.length>50)
      console.log('PASS 50 reports timestamp parses',keys.length,'distinct values',unique.length)
    }
    if(!smoke){
      await p.locator('.pg-btn').nth(2).click()
      await verify(2,50)
      await p.locator('.pg-btn').nth(1).click()
      await verify(1,50)
    }
    if(parseMode){
      // Parent overview and first list fetch can overlap; later reads follow picker/pager actions.
      assert.deepEqual(reads.slice(0,2).sort((a,b)=>a[1]-b[1]),[[1,1],[1,10]])
      assert.deepEqual(reads.slice(2),smoke?[[1,50]]:[[1,50],[2,50],[1,50]])
    }
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
    console.log('PASS headers/latest/expanded histories, same-time, invalid/missing/epoch/pre-epoch, reads',JSON.stringify(reads))
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
