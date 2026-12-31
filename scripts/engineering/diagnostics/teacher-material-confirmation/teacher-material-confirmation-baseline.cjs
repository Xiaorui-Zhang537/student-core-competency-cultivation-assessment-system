// Diagnostic only. Node 22+, exact promoted teacher source, locked Vue runtime.
// Uses original saveMaterials (TS syntax stripped; no handler rewrite). A synthetic GET returns
// an Array subclass; map/filter preserve its species. Its includes delegates to native includes,
// with a transparent Proxy counting numeric slot reads (not elapsed time or network bytes).
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),A=require('node:assert/strict')
const {stripTypeScriptTypes}=require('node:module')
const front=path.resolve(process.argv[2]||'frontend')
const file=fs.readFileSync(path.join(front,'src/features/teacher/views/CourseDetailView.vue'))
const blob=crypto.createHash('sha1').update('blob '+file.length+'\0').update(file).digest('hex')
A.equal(blob,'76150427a589e585250e0031f67bc2fadbc01fba')
const source=file.toString();const take=(a,b)=>{const start=source.indexOf(a),end=source.indexOf(b,start);A(start>=0&&end>start);return source.slice(start,end)}
const code=take('const materialSelectOptions = ','// Glass select options')+take('function firstMaterialById(','function materialNamesFor(')+take('const saveMaterials = ','// ---- Auto save')
const {computed,ref,version}=require(path.join(front,'node_modules/vue'));console.log('SOURCE',blob,'Vue',version)
const saveMaker=new Function('materials','computed','canEditLessonMaterials','lessonApi','setTimeout',stripTypeScriptTypes(code)+'\nvoid materialSelectOptions.value; return saveMaterials;')
const normalize=xs=>[...new Set(xs.map(Number).filter(x=>!Number.isNaN(x)&&x>0))]
const range=n=>Array.from({length:n},(_,i)=>i+1)
async function run(name,ids,batches,expected){
 const uniq=normalize(ids),puts=[],waits=[],counts=[],labels=xs=>xs.map((id,i)=>({id,label:'at-'+i+':'+id}))
 const files=range(201).map(id=>({id,originalName:'Library '+id,label:'lib-'+id})),row={id:17,_materialFileIds:[...ids],_materialFiles:[]};let gets=0
 const api={updateLessonContent:async(id,p)=>puts.push([id,p]),getLessonMaterials:async id=>{
  A.equal(id,'17');A(gets<batches.length,'extra GET')
  const m={calls:0,slots:0};counts.push(m)
  class MarkedServerRows extends Array {
   includes(x,...rest){
    m.calls++
    return Array.prototype.includes.call(new Proxy(this,{get(target,k,receiver){
     if(typeof k==='string' && /^(?:0|[1-9][0-9]*)$/.test(k))m.slots++
     return Reflect.get(target,k,receiver)
    }}),x,...rest)
   }
  }
  const rows=MarkedServerRows.from(labels(batches[gets++]));return {data:rows}
 }}
 const save=saveMaker(ref(files),computed,()=>true,api,(cb,ms)=>{waits.push(ms);queueMicrotask(cb)})
 await save(row)
 A.deepEqual(puts,[['17',{materialFileIds:uniq}]]);A.deepEqual(waits,Array(batches.length-1).fill(220));A.equal(gets,batches.length)
 const last=labels(batches.at(-1)),fetched=last.map(x=>Number(x.id)).filter(x=>!Number.isNaN(x)),union=[...new Set([...fetched,...uniq])]
 const server=new Map(last.map(r=>[String(r.id),r.label]))
 A.deepEqual(row._materialFileIds,union)
 A.deepEqual(row._materialFiles.map(f=>f.label),union.map(id=>server.get(String(id))??(Number.isInteger(id)&&id>0&&id<=201?'lib-'+id:null)).filter(x=>x!==null))
 A.deepEqual(counts.map(x=>[x.calls,x.slots]),expected)
 console.log('PASS',name,'selected',uniq.length,'GET',gets,'waits',waits.join(',')||'-','calls/slot reads per GET',expected.map(x=>x.join('/')).join(', '),'total slots',counts.reduce((n,x)=>n+x.slots,0))
}
;(async()=>{
 for(const k of [1,8,32,64]){
  const ids=range(k),full=[...ids].reverse(),end=ids.slice(0,-1),first=ids.slice(1),fullCost=k*(k+1)/2,endCost=(k-1)*k/2+k-1
  await run('full-reverse',ids,[full],[[k,fullCost]])
  await run('miss-first-final-partial',ids,[first,first,first],Array(3).fill([1,k-1]))
  await run('miss-last-final-partial',ids,[end,end,end],Array(3).fill([k,endCost]))
  await run('miss-last-twice-then-covered',ids,[end,end,full],[[k,endCost],[k,endCost],[k,fullCost]])
 }
 const odd=['not-a-number','01',2,'02','2','NaN',4]
 await run('duplicate and invalid IDs incl raw noncanonical string fallback',[1,2,'02',3,'x',NaN,-1],[odd,odd,odd],Array(3).fill([3,8]))
 await run('empty selection preserves server-only extra',[0,-1,'x'],[[99,'NaN']],[[0,0]])
})().catch(err=>{console.error(err);process.exitCode=1})
