// Exercise the actual source handler from each pinned blob, under one locked Vue. Synthetic normal GETs only.
const A=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {stripTypeScriptTypes}=require('node:module')
const [oldF,newF,vueRoot]=process.argv.slice(2),{computed,ref,version}=require(path.resolve(vueRoot,'node_modules/vue'))
A.equal(version,'3.5.29')
const blobs=['76150427a589e585250e0031f67bc2fadbc01fba','462a1e983fd097fa5ca03ffb4dfe4048d7803c63']
const makers=[oldF,newF].map((front,index)=>{
 const f=fs.readFileSync(path.join(front,'src/features/teacher/views/CourseDetailView.vue')),hash=crypto.createHash('sha1').update('blob '+f.length+'\0').update(f).digest('hex')
 A.equal(hash,blobs[index]);const s=f.toString(),take=(a,b)=>{let x=s.indexOf(a),y=s.indexOf(b,x);A(x>=0&&y>x);return s.slice(x,y)}
 const code=take('const materialSelectOptions = ','// Glass select options')+take('function firstMaterialById(','function materialNamesFor(')+take(index?'function confirmedMaterialIds(':'const saveMaterials = ','// ---- Auto save')
 return new Function('materials','computed','canEditLessonMaterials','lessonApi','setTimeout','Set',stripTypeScriptTypes(code)+'\nvoid materialSelectOptions.value; return saveMaterials;')
})
const range=n=>Array.from({length:n},(_,i)=>i+1), normalize=ids=>[...new Set(ids.map(Number).filter(v=>!Number.isNaN(v)&&v>0))]
async function run(make,name,ids,batches) {
 const norm=normalize(ids), expected=Array.from(batches);let m,puts=[],waits=[],trace=[],gets=0
 const files=range(201).map(id=>({id,originalName:'Library '+id,label:'lib-'+id})),row={id:17,_materialFileIds:[...ids],_materialFiles:[]}
 class MeasuredSet extends Set{
   constructor(xs){super();if(m)m.sets++;if(xs)for(const v of xs)this.add(v)}
   has(v){if(m)m.has++;return super.has(v)}
   add(v){if(m)m.inserts++;return super.add(v)}
   delete(v){if(m)m.deletes++;return super.delete(v)}
 }
 const api={updateLessonContent:async(id,p)=>puts.push([id,p]),getLessonMaterials:async id=>{
   A.equal(id,'17');A(gets<expected.length,name+' extra GET')
   m={calls:0,slots:0,sets:0,has:0,inserts:0,deletes:0,rowIdReads:0};trace.push(m)
   class Rows extends Array{
     _probe(method,x,rest){m.calls++;return Array.prototype[method].call(new Proxy(this,{get(t,k,r){if(typeof k==='string'&&/^(?:0|[1-9][0-9]*)$/.test(k))m.slots++;return Reflect.get(t,k,r)}}),x,...rest)}
     includes(x,...rest){return this._probe('includes',x,rest)}
     indexOf(x,...rest){return this._probe('indexOf',x,rest)}
   }
   return {data:Rows.from(expected[gets++],(id,i)=>({get id(){m.rowIdReads++;return id},label:'at-'+i+':'+id}))}
 }}
 const save=make(ref(files),computed,()=>true,api,(cb,ms)=>{waits.push(ms);queueMicrotask(cb)},MeasuredSet)
 await save(row)
 A.deepEqual(puts,[['17',{materialFileIds:norm}]]);A.equal(gets,expected.length);A.deepEqual(waits,Array(gets-1).fill(220))
 const last=expected.at(-1),fetched=last.map(Number).filter(x=>!Number.isNaN(x)),union=[...new Set([...fetched,...norm])],raw=new Map(last.map((id,i)=>[String(id),'at-'+i+':'+id]))
 A.deepEqual(row._materialFileIds,union);A.deepEqual(row._materialFiles.map(x=>x.label),union.map(id=>raw.get(String(id))??(Number.isInteger(id)&&id>0&&id<=201?'lib-'+id:null)).filter(x=>x!==null))
 return {trace,traffic:{puts,gets,waits},ids:row._materialFileIds,labels:row._materialFiles.map(x=>x.label)}
}
const cases=[]
for(const k of [1,2,8,32,64]){
 const ids=range(k),reverse=[...ids].reverse(),missLast=ids.slice(0,-1),missFirst=ids.slice(1),fillN=xs=>[...xs,201]
 for(const [key,batches] of Object.entries({fullReverse:[reverse],fullInOrder:[ids],missFirstShort:[missFirst,missFirst,missFirst],missLastShort:[missLast,missLast,missLast],late:[missLast,missLast,reverse],equalLengthFirstAbsent:Array(3).fill(fillN(missFirst)),equalLengthLastAbsent:Array(3).fill(fillN(missLast))})){
  cases.push([key+'-'+k,ids,batches])
 }
}
cases.push(['raw-strings',[1,2,'02',3,'x',NaN,-1],Array(3).fill(['not-a-number','01',2,'02','2','NaN',4])],
 ['extras only',[-1,'NaN'],[[99,'NaN']]],
 ['empty both',[],[[]]],
 ['sparse selected, large server',[1,2,3],[[...range(201)].reverse()]],
 ['miss second in broad result',[1,202,2],Array(3).fill(range(201))],
 ['miss first in broad result',[202,2,1],Array(3).fill(range(201))],
 ['duplicate server with numeric string 01',[1,'02',3],Array(3).fill(['01','01','02',2])],
 ['coverage only final; server duplicate order',[1,2,3],[[1,1,1],[1,2,2],['03',2,'1',3,3,1]]],
 ['non-finite and extras',[Infinity,1],[[Infinity,2,-1,0,-0,'NaN',1]]])
const totals=r=>Object.fromEntries(Object.keys(r.trace[0]).map(k=>[k,r.trace.reduce((n,m)=>n+m[k],0)]))
;(async()=>{console.log('SOURCE',blobs.join(' -> '),'Vue',version)
 for(const [name,ids,batches] of cases){
  const a=await run(makers[0],name,ids,batches),b=await run(makers[1],name,ids,batches)
  A.deepEqual(a.traffic,b.traffic);A.deepEqual(a.ids,b.ids);A.deepEqual(a.labels,b.labels)
  const x=totals(a),y=totals(b);A(y.slots<=x.slots,name+' includes slots must not increase')
  if(name==='fullReverse-64'){A.equal(x.slots,2080);A.equal(y.slots,64);A.equal(y.has,63);A.equal(y.inserts,64)}
  if(name==='missLastShort-64'){A.equal(x.slots,6237);A.equal(y.slots,0);A.equal(y.sets,1);A.equal(y.inserts,127);A.equal(y.deletes,0);A.equal(y.rowIdReads,252)}
  if(name==='miss first in broad result'){A.equal(y.sets,1);A.equal(y.has,0);A.equal(y.inserts,204)}
  console.log('PASS',name,JSON.stringify(x),'->',JSON.stringify(y),'requests',1+'PUT/'+a.traffic.gets+'GET')
 }
 console.log('Verified',cases.length,'paired cases, matching ID order, file label precedence, PUT, GET and 220ms retry sequence')
})().catch(e=>{console.error(e);process.exitCode=1})
