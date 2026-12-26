// Synthetic read-only, loopback SPA comparison: admin Tools > Specific members.
// Usage: node admin-recipient-search.cjs /path/to/dist before|after [--smoke] [--ticket-counts|--ticket-counts-baseline]
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode = process.argv[3]
assert(['before','after'].includes(mode))
const before = mode === 'before', origin = 'http://127.0.0.1:39186'
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const ticketMode = process.argv.includes('--ticket-counts') ? 'once' :
  process.argv.includes('--ticket-counts-baseline') ? 'baseline' : ''
async function main() {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE, headless:true})
  try {
    const p = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
    p.setDefaultTimeout(8000)
    const requests=[], writes=[], errors=[], checks=[]
    const ok = (r,data) => r.fulfill({json:{code:200,data}})
    const btn = name => p.getByRole('button',{name,exact:true})
    await p.addInitScript(() => {
      localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture')
      window.EventSource = class { addEventListener() {} close() {} }
      // Record completed lookups, including two with the same query, before asserting DOM.
      window.__done=0
      const send=XMLHttpRequest.prototype.send
      XMLHttpRequest.prototype.send=function(...args) {
        this.addEventListener('loadend',()=>{if(this.responseURL && new URL(this.responseURL).pathname==='/api/admin/users') window.__done++})
        return send.apply(this,args)
      }
    })
    const ticketReads = []
    let ticketPage = 0
    if (ticketMode) await p.addInitScript(() => {
      // Count visits by filter and for-of only for this fixture's 20 ticket rows.
      window.ticketSummaryVisits = { filter: 0, iterator: 0 }
      const marked = rows => rows?.length === 20 && rows[0]?.fixtureTally === true
      const filter = Array.prototype.filter, iterate = Array.prototype[Symbol.iterator]
      Array.prototype.filter = function (fn, ctx) {
        if (!marked(this)) return filter.call(this, fn, ctx)
        return filter.call(this, (item, i, list) => {
          window.ticketSummaryVisits.filter++
          return fn.call(ctx, item, i, list)
        })
      }
      Array.prototype[Symbol.iterator] = function () {
        const it = iterate.call(this)
        if (!marked(this)) return it
        const next = it.next.bind(it)
        it.next = () => {
          const result = next()
          if (!result.done) window.ticketSummaryVisits.iterator++
          return result
        }
        return it
      }
    })
    p.on('pageerror',e=>errors.push(e.message))
    await p.routeWebSocket('**/*',ws=>ws.close())
    await p.route('**/*',async r=>{
      const q=r.request(), u=new URL(q.url())
      if(q.method()!=='GET'){writes.push(q.method()+' '+u.pathname);return r.abort()}
      if(u.origin!==origin)return r.abort()
      const k=u.pathname
      if(!k.startsWith('/api/')) {
        const file=path.resolve(dist,path.extname(k)?'.'+k:'index.html')
        return file.startsWith(dist+path.sep)?r.fulfill({path:file}).catch(()=>r.abort()):r.abort()
      }
      if(k==='/api/admin/users' && u.searchParams.has('keyword')) {
        requests.push({r,keyword:u.searchParams.get('keyword'), params:[...u.searchParams]})
        return
      }
      if(k==='/api/users/profile')return ok(r,{id:12,role:'ADMIN',username:'Fixture'})
      if (ticketMode && k === '/api/admin/help/tickets') {
        ticketReads.push(u.pathname + u.search)
        const statuses = ['open','open','open','open','open','open','open','in_progress','in_progress','in_progress',
          'resolved','resolved','resolved','resolved','closed','closed','other','OPEN',null,undefined]
        const visible = ticketPage === 0 ? statuses : ticketPage === 1 ? [] : ['closed','in_progress']
        const items = visible.map((status, i) => ({id: 100+i, title: 'Ticket fixture '+i, status, fixtureTally: true}))
        return ok(r, {items,total:items.length,page:1,size:20,totalPages:items.length ? 1 : 0})
      }
      if (ticketMode && k === '/api/admin/help/tickets/100') {
        ticketReads.push(k)
        return ok(r, {ticket:{id:100,title:'Selected fixture',status:ticketPage===0?'open':'closed'},messages:[]})
      }
      if(k.includes('/tickets'))return ok(r,{items:[],total:0,page:1,size:20,totalPages:0})
      if(k.includes('unread'))return ok(r,0)
      return ok(r,[])
    })
    await p.goto(origin+'/admin/tools',{waitUntil:'domcontentloaded'})
    if (ticketMode) {
      const values = p.locator('main .grid').first().locator('.text-3xl')
      async function checkCards(expected) {
        await p.waitForFunction(expected => {
          const cards = document.querySelector('main .grid')?.querySelectorAll('.text-3xl')
          return cards?.length === 4 && expected.every((v,i) => cards[i].textContent.trim() === String(v))
        }, expected)
        assert.deepEqual((await values.allTextContents()).slice(0,3).map(s => Number(s.trim())), expected)
      }
      await checkCards([7,3,6]); await p.getByText('Selected fixture',{exact:true}).waitFor()
      const measured = await p.evaluate(() => window.ticketSummaryVisits)
      assert.deepEqual(measured, ticketMode === 'once' ? {filter:0,iterator:20} : {filter:60,iterator:0})
      const refresh = btn('Refresh queue')
      ticketPage = 1; await refresh.click(); await checkCards([0,0,0])
      ticketPage = 2; await refresh.click(); await checkCards([0,1,1])
      await p.getByText('Selected fixture',{exact:true}).waitFor()
      const list = '/api/admin/help/tickets?page=1&size=20', detail = '/api/admin/help/tickets/100'
      assert.deepEqual(ticketReads,[list,detail,list,list,detail])
      console.log('PASS ticket cards mixed/empty/replacement', JSON.stringify({measured,ticketReads}))
    }
    const choose=async(from,to)=>{
      await btn(from).click()
      await p.locator('.ui-popover-menu').getByRole('button',{name:to,exact:true}).click()
    }
    await choose('All members','Specific members')
    const input=p.getByPlaceholder('Search by name, student no, staff no, username, or email',{exact:true})
    const row=label=>p.getByRole('button',{name:new RegExp('^'+label+' User ID:')})
    const spin=p.getByText('Searching members…',{exact:true})
    const empty=p.getByText('No matching members',{exact:true})
    async function nextRequest(index,word){
      for(let n=0;n<400 && requests.length===index;n++)await wait(15)
      assert.equal(requests.length,index+1,'one request for '+word)
      assert.equal(requests[index].keyword,word.trim())
      return requests[index]
    }
    async function search(word){
      const index=requests.length
      await input.fill(word)
      return nextRequest(index,word)
    }
    let completed=0
    async function finish(req,label,kind='success') {
      assert(!req.finished);req.finished=true
      if(kind==='failure')await req.r.fulfill({status:503,json:{code:503,data:null,message:label}})
      else await ok(req.r,{items:kind==='empty'?[]:[{id:9000+requests.indexOf(req),nickname:label,username:'synthetic',role:'student'}],total:kind==='empty'?0:1,page:1,size:10})
      await p.waitForFunction(n=>window.__done===n,++completed)
      await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    }
    // Older success after a newer successful result.
    const a=await search('slow'), b=await search('fast')
    await finish(b,'Newer fixture')
    await row('Newer fixture').waitFor()
    await finish(a,'Older fixture')
    assert.equal(await row(before?'Older fixture':'Newer fixture').count(),1)
    assert.equal(await row(before?'Newer fixture':'Older fixture').count(),0)
    checks.push('late success vs newer result')

    if(!process.argv.includes('--smoke')) {
      // Older success while current is still pending may not remove its loading state or expose a selectable old row.
      const c=await search('early'), d=await search('pending')
      await finish(c,'Early fixture')
      assert.equal(await spin.count(),before?0:1)
      assert.equal(await row('Early fixture').count(),before?1:0)
      await finish(d,'Current fixture')
      await row('Current fixture').click()
      await btn('Current fixture ×').waitFor()
      checks.push('current loading and result selection')

      const e=await search('clear')
      await input.locator('..').getByRole('button').click()
      await row('Current fixture').waitFor({state:'detached'})
      await finish(e,'Cleared fixture')
      assert.equal(await input.inputValue(),'')
      assert.equal(await row('Cleared fixture').count(),before?1:0)
      await btn('Current fixture ×').waitFor()
      checks.push('clear during lookup; chosen chip retained')

      const f=await search('leave-mode')
      await choose('Specific members','By role')
      await choose('Student','Teacher')
      await btn('Teacher').waitFor()
      await finish(f,'Wrong mode fixture')
      await choose('By role','Specific members')
      assert.equal(await input.inputValue(),'')
      assert.equal(await row('Wrong mode fixture').count(),before?1:0)
      await btn('Current fixture ×').waitFor()
      checks.push('target switch and return')

      const g=await search('repeat'), h=await search('middle'), i=await search('repeat')
      await finish(i,'Latest repeat');await row('Latest repeat').waitFor()
      await finish(h,'MIDDLE STALE FAILURE','failure')
      if(before)await p.getByText('MIDDLE STALE FAILURE',{exact:true}).waitFor()
      else await p.waitForTimeout(380)
      assert.equal(await p.getByText('MIDDLE STALE FAILURE',{exact:true}).count(),before?1:0)
      await finish(g,'First repeat')
      assert.equal(await row(before?'First repeat':'Latest repeat').count(),1)
      checks.push('A-B-A; stale error and stale success')

      const j=await search('legitimate-error')
      await finish(j,'CURRENT SEARCH FAILURE','failure')
      await p.getByText('CURRENT SEARCH FAILURE',{exact:true}).waitFor()
      assert.equal(await spin.count(),0)
      const k=await search('  no-match  ')
      await finish(k,'','empty');await empty.waitFor()
      await btn('Current fixture ×').click()
      assert.equal(await btn('Current fixture ×').count(),0)
      checks.push('current failure, trimmed empty-result query, remove selected chip')

      const index=requests.length
      await input.evaluate(async el=>{
        for(const s of ['part','partial','partial-final']){
          el.value=s
          el.dispatchEvent(new Event('input',{bubbles:true}))
          await Promise.resolve()
        }
      })
      const l=await nextRequest(index,'partial-final')
      await finish(l,'Debounce result')
      await row('Debounce result').waitFor()
      assert.equal(requests.length,index+1)
      checks.push('rapid keystrokes make one final-term lookup')

      const m=await search('exit-pending')
      await btn('Courses').click()
      await p.waitForURL('**/admin/courses')
      await input.waitFor({state:'detached'})
      await finish(m,'EXIT STALE FAILURE','failure')
      if(before)await p.getByText('EXIT STALE FAILURE',{exact:true}).first().waitFor()
      else await p.waitForTimeout(380)
      assert.equal(await p.getByText('EXIT STALE FAILURE',{exact:true}).count()>0,before)
      checks.push('in-flight failure after page exit')
    }
    for(const req of requests){
      assert(req.finished)
      assert.deepEqual(Object.fromEntries(req.params),{page:'1',size:'10',keyword:req.keyword,role:'',status:'',includeDeleted:'false'})
    }
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
    console.log(JSON.stringify({mode,checks,queries:requests.map(x=>x.keyword),writes,pageErrors:errors}))
  } finally { await browser.close() }
}
main().catch(err=>{console.error(err);process.exitCode=1})
