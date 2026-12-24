// Real teacher table controls; all data is local and synthetic. Reject every non-GET.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const [bundle, version] = process.argv.slice(2)
assert(['before','after'].includes(version))
const before = version === 'before', dist = path.resolve(bundle)
const base = 'http://127.0.0.1:39734', endpoint = '/api/teachers/analytics/course/51/students'
const records = Array.from({length:40},(_,i)=>({
  studentId:101+i,studentName:'Fixture '+(101+i), studentNo:'F'+(101+i),radarArea:50-i,averageGrade:80
}))
const page1 = records.slice(0,20), page2 = records.slice(20)
async function main() {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  try {
    const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce',viewport:{width:1440,height:960}})
    page.setDefaultTimeout(20000)
    await page.addInitScript(()=>{localStorage.setItem('token','synthetic-teacher');localStorage.setItem('locale','en-US');window.EventSource=class{addEventListener(){}close(){}}})
    const reads=[], writes=[], errors=[], result={}
    await page.routeWebSocket('**/*',w=>w.close());page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url())
      if(r.request().method()!=='GET'){writes.push(r.request().method()+' '+u.pathname);return r.abort()}
      if(u.origin!==base)return r.abort()
      if(!u.pathname.startsWith('/api/')){
        const f=path.resolve(dist,path.extname(u.pathname)?'.'+u.pathname:'index.html')
        return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
      }
      let value=[]
      if(u.pathname==='/api/users/profile')value={id:31,username:'Fixture',role:'TEACHER'}
      else if(u.pathname==='/api/courses/51')value={id:51,title:'Fixture course'}
      else if(u.pathname===endpoint){
        const q=Object.fromEntries(u.searchParams);reads.push(q)
        const rows = records.filter(x=>x.studentName.toLowerCase().includes((q.search||'').toLowerCase()))
        value={items:rows.slice((+q.page-1)*20,+q.page*20),total:rows.length}
      } else if(u.pathname.includes('unread/count'))value=0
      return r.fulfill({json:{code:200,data:value}})
    })
    const header=page.locator('thead input[type=checkbox]'), exportButton=page.locator('main').getByRole('button',{name:'Export',exact:true})
    const row=id=>page.locator('tbody input[type=checkbox][value="'+id+'"]')
    async function state(key,expectedRows,checkedRows,headerState,toolbar) {
      const expected=expectedRows.map(x=>x.studentId)
      await page.waitForFunction(xs=>JSON.stringify(Array.from(document.querySelectorAll('tbody input[type=checkbox]'),e=>+e.value))===JSON.stringify(xs),expected)
      const actualChecked=await page.locator('tbody input:checked').evaluateAll(xs=>xs.map(x=>+x.value))
      const actualHeader=await header.evaluate(e=>[e.checked,e.indeterminate,e.disabled])
      assert.deepEqual(actualChecked,checkedRows,key+' checked rows')
      assert.deepEqual(actualHeader,headerState,key+' header')
      assert.equal(await exportButton.isVisible(),toolbar,key+' batch toolbar')
      const staleCounts={equalSizedNewPage:20,partialOnPage2:21,keepIntersection:2,emptyAfterSelection:2}
      if(toolbar){
        const n=before && Object.hasOwn(staleCounts,key)?staleCounts[key]:actualChecked.length
        assert.equal(await page.getByText('Selected '+n,{exact:true}).count(),1,key+' exact selection count')
      }
      result[key]={rows:expected.length,checked:actualChecked.length,header:actualHeader,batch:toolbar}
    }
    const none=[false,false,false], full=[true,false,false], partial=before?none:[false,true,false]
    async function search(text) {
      const response=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname===endpoint && (u.searchParams.get('search')||'')===text})
      await page.locator('.filters-row input').fill(text);await response
    }
    await page.goto(base+'/teacher/courses/51/students',{waitUntil:'domcontentloaded'})
    await state('initial',page1,[],none,false)
    await header.check();await state('selectPage',page1,page1.map(x=>x.studentId),full,true)
    await page.locator('button.pg-btn').nth(2).click()
    await state('equalSizedNewPage',page2,[],before?full:none,before)
    await row(121).check()
    await state('partialOnPage2',page2,[121],partial,true)
    const [d] = await Promise.all([page.waitForEvent('download'),exportButton.evaluate(b=>b.click())])
    assert.equal(d.suggestedFilename(),'course_51_students_selected.csv')
    const parts=[];for await(const b of await d.createReadStream())parts.push(b)
    const csv=Buffer.concat(parts).toString('utf8').trimEnd().split('\n')
    assert.equal(csv.length,2);assert.match(csv[1],/^"F121","Fixture 121",/)

    // Fresh visit isolates filter behavior from the old page-1 selection in the baseline.
    await page.reload({waitUntil:'domcontentloaded'});await state('revisit',page1,[],none,false)
    await row(101).check();await row(102).check()
    await state('partialOnPage1',page1,[101,102],partial,true)
    await search('Fixture 101');await state('keepIntersection',[records[0]],[101],before?none:full,true)
    await search('');await state('clearFilter',page1,before?[101,102]:[101],partial,true)
    await search('absent');await state('emptyAfterSelection',[],[],before?none:[false,false,true],before)
    await search('');await state('restoreRows',page1,before?[101,102]:[],none,before)
    // The empty roster with an initially empty selection must never count as "all selected".
    await page.reload({waitUntil:'domcontentloaded'});await state('reset',page1,[],none,false)
    await search('absent');await state('emptyInitially',[],[],before?full:[false,false,true],false)
    assert.deepEqual(reads.map(q=>[q.page,q.search||'']),[['1',''],['2',''],['1',''],['1','Fixture 101'],['1',''],['1','absent'],['1',''],['1',''],['1','absent']])
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
    console.log('PASS '+version,JSON.stringify({result,reads:reads.length,writes,errors,batchCsvRows:csv.length-1}))
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
