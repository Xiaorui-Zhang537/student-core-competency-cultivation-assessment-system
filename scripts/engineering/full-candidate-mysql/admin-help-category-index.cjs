// Render synthetic help articles in the admin tools page; intercept all network traffic.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dist = path.resolve(process.argv[2]), mode=process.argv[3]
assert(['before','after'].includes(mode))
const origin = 'http://127.0.0.1:39032', start = 8200000
const categories = Array.from({length:40}, (_,i)=>({id:start+i,slug:'fixture-category-'+i,name:i===37?'':'Fixture category '+i,sort:i}))
categories.push({id:start+1,slug:'fixture-category-duplicate',name:'Never the first match',sort:41})
const ids = [start+39,start+20,start+1,start+37,String(start+20),start+51,0,null]
const expected = ['Fixture category 39','Fixture category 20','Fixture category 1','#'+(start+37),'#'+(start+20),'#'+(start+51),'-','-']
const rows = Array.from({length:32},(_,i)=>({id:9000+i,title:'Fixture article '+i,slug:'sl-'+i,categoryId:ids[i%8],published:i%2===0,contentMd:'Body '+i}))
async function main(){
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
 try{
  const p=await b.newPage({serviceWorkers:'block',reducedMotion:'reduce'});p.setDefaultTimeout(9000)
  const reads=[],writes=[],errors=[]
  await p.addInitScript(()=>{
    localStorage.setItem('locale','en-US');localStorage.setItem('token','fixture')
    window.EventSource=class{addEventListener(){}close(){}}
    const c=window.work={scans:0,comparisons:0,indexSets:0,lookups:0}
    const find=Array.prototype.find
    Array.prototype.find=function(cb,arg){
      if(this[0]?.slug!=='fixture-category-0')return find.call(this,cb,arg)
      c.scans++;return find.call(this,(v,i,a)=>{c.comparisons++;return cb.call(arg,v,i,a)})
    }
    const get=Map.prototype.get,set=Map.prototype.set
    Map.prototype.set=function(k,v){if((k===8200000 && v==='Fixture category 0')||get.call(this,8200000)==='Fixture category 0')c.indexSets++;return set.call(this,k,v)}
    Map.prototype.get=function(k){if(get.call(this,8200000)==='Fixture category 0')c.lookups++;return get.call(this,k)}
  })
  p.on('pageerror',e=>errors.push(e.message))
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',async r=>{
    const q=r.request(),u=new URL(q.url()),key=u.pathname
    if(q.method()!=='GET'){writes.push(q.method()+' '+key);return r.abort()}
    if(u.origin!==origin)return r.abort()
    if(!key.startsWith('/api/')){
      const f=path.resolve(dist,path.extname(key)?'.'+key:'index.html')
      return f.startsWith(dist+path.sep)?r.fulfill({path:f}).catch(()=>r.abort()):r.abort()
    }
    reads.push(key)
    const ok=data=>r.fulfill({json:{code:200,data}})
    if(key==='/api/users/profile')return ok({id:12,role:'ADMIN',username:'Fixture'})
    if(key==='/api/help/categories')return ok(categories)
    if(key==='/api/admin/help/articles')return ok(reads.filter(k=>k===key).length===1?rows:[...rows].reverse())
    if(key.includes('/tickets'))return ok({items:[],total:0,page:1,size:20,totalPages:0})
    if(key.includes('unread'))return ok(0)
    return ok([])
  })
  await p.goto(origin+'/admin/tools',{waitUntil:'domcontentloaded'})
  const cards=p.locator('div.rounded-3xl').filter({has:p.locator(':scope > div.flex > div > div > .break-all')})
  const verify=async(inOrder)=>{
    await p.getByText(inOrder[0].title,{exact:true}).first().waitFor()
    const snap=await cards.evaluateAll(cs=>cs.map(c=>[c.querySelector('div.break-all').textContent.trim(),c.querySelectorAll('.mt-2 > span')[1].textContent.trim()]))
    assert.deepEqual(snap,inOrder.map(r=>[r.title,expected[(r.id-9000)%8]]))
    return p.evaluate(()=>({...window.work}))
  }
  const initial=await verify(rows)
  if(!process.argv.includes('--smoke')){
    await p.getByRole('button',{name:'Refresh articles',exact:true}).click()
    await p.waitForFunction(()=>document.querySelector('main div.break-all')!==null && [...document.querySelectorAll('main div.font-semibold.break-all')][0]?.textContent==='Fixture article 31')
    const final=await verify([...rows].reverse())
    assert.equal(reads.filter(k=>k==='/api/admin/help/articles').length,2)
    assert(mode==='before'?final.comparisons>initial.comparisons:final.indexSets===initial.indexSets && final.lookups>initial.lookups)
    console.log('after-refresh',final)
  }
  if(mode==='before')assert(initial.scans>=24 && initial.comparisons>=700 && initial.indexSets===0)
  else assert(initial.scans===0 && initial.comparisons===0 && initial.lookups>=24 && initial.indexSets===40)
  assert.equal(reads.filter(k=>k==='/api/help/categories').length,1)
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
  console.log('initial',initial,'rows',rows.length,'categories',categories.length,'reads',reads,'writes',writes.length,'pageErrors',errors.length)
 }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
