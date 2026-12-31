// Paired exact source test: the component's unmodified async save handler and first-hit index.
// Synthetic library, PUT, GET and timer only. Hosted run uses the installed, locked Vue runtime.
const fs=require('node:fs'),p=require('node:path'),A=require('node:assert/strict'),{stripTypeScriptTypes}=require('node:module')
const [before,after]=process.argv.slice(2,4)
const fallbackVue={shallowRef(value){return {value}},computed(get){let data,last;return {get value(){const snap=fallbackVue.current.value;if(snap!==last){data=get();last=snap}return data}}}}
function make(front,initial,allowed=true,deep=false){
 const src=fs.readFileSync(p.join(front,'src/features/teacher/views/CourseDetailView.vue'),'utf8')
 const take=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);A(i>=0&&j>i);return src.slice(i,j)}
 const extract=take('const materialSelectOptions = ','// Glass select options')+take('function firstMaterialById(','function materialNamesTitle(' )+take('const saveMaterials = ','// ---- Auto save')
 const runtime=fs.existsSync(p.join(front,'node_modules/vue/package.json'))?require(p.resolve(front,'node_modules/vue')):fallbackVue
 if(process.env.REQUIRE_ACTUAL_VUE==='1')A.notEqual(runtime,fallbackVue)
 const material=(deep?runtime.ref:runtime.shallowRef)(initial);fallbackVue.current=material
 let api={},allocations=0;const waits=[],events=[];class FixtureMap extends Map { constructor(...args){super(...args);allocations++} }
 const save=new Function('materials','computed','canEditLessonMaterials','lessonApi','setTimeout','console','Map',
   stripTypeScriptTypes(extract)+'\nreturn {save:saveMaterials,options:materialSelectOptions,names:materialNamesFor}')(material,runtime.computed,()=>allowed,api,(fn,ms)=>{waits.push(ms);queueMicrotask(fn)}, {error:()=>events.push('write error')},FixtureMap)
 return {save:save.save,options:save.options,names:save.names,allocations:()=>allocations,material,api,waits,events}
}
const label=(id,tag)=>tag+'/'+id
const rows=(size,tag,stats,dup=true)=>{const result=Array.from({length:size},(_,i)=>{const id=i+1;return {get id(){stats.n++;return id%2===0?String(id):id},label:label(id,tag)}});if(dup)result.push({get id(){stats.n++;return String(size-1)},label:'shadow'});return result}
const normalize=x=>[...new Set(x.map(Number).filter(v=>!isNaN(v)&&v>0))]
const decode=xs=>xs.map(x=>x.label)
const snap=r=>[[...r._materialFileIds],decode(r._materialFiles)]
async function scenario(front,spec){
 const n=201,stats={n:0},ids=spec.ids,uniq=normalize(ids),fresh=spec.replace
 const m=make(front,rows(n,'old',stats),!spec.guard),row={id:17,_materialFileIds:ids.slice(),_materialFiles:[{label:'initial'}]}
 void m.options.value;stats.n=0; const sent=[],trace=[];let optimistic,reads=0;
 m.api.updateLessonContent=async(id,pack)=>{sent.push([id,pack]);trace.push('PUT');optimistic=snap(row);if(spec.writeFail)throw Error('synthetic write failure')}
 const mock=spec.responses||[uniq.map(x=>({id:String(x),label:'server/'+x}))]
 m.api.getLessonMaterials=async id=>{A.equal(id,'17');trace.push('GET');if(fresh&&reads===0)m.material.value=rows(n,'new',stats);const r=mock[reads++];A(r!==undefined,'unexpected extra read');if(r===false)throw Error('synthetic read failure');return {data:r}}
 await m.save(row)
 const writes=spec.guard?0:1
 A.equal(sent.length,writes)
 if(writes){A.deepEqual(sent,[['17',{materialFileIds:uniq}]]);A.deepEqual(optimistic,[uniq,uniq.filter(x=>x<=n).map(x=>label(x,'old'))])}
 const expectedCount=spec.guard||spec.writeFail?0:mock.length
 A.equal(reads,expectedCount);A.deepEqual(m.waits,Array(Math.max(0,expectedCount-1)).fill(220))
 let expected
 if(spec.guard)expected=[ids,['initial']]
 else if(spec.writeFail||mock.at(-1)===false)expected=[uniq,uniq.filter(x=>x<=n).map(x=>label(x,fresh&&!spec.writeFail?'new':'old'))]
 else {const last=mock.at(-1),uni=[...new Set([...last.map(x=>Number(x.id)).filter(v=>!isNaN(v)),...uniq])];const index=new Map(last.map(x=>[String(x.id),x.label]));expected=[uni,uni.map(id=>index.get(String(id))??(id>=1&&id<=n?label(id,fresh?'new':'old'):null)).filter(Boolean)]}
 A.deepEqual(snap(row),expected);return {count:stats.n,trace,waits:m.waits,optimistic,final:snap(row)}
}
async function latest(front){
 const st={n:0},m=make(front,rows(201,'old',st)),row={id:20,_materialFileIds:[198,199],_materialFiles:[]}
 const deferred=[],puts=[];m.api.updateLessonContent=async(_,v)=>puts.push(v.materialFileIds)
 m.api.getLessonMaterials=()=>new Promise(resolve=>deferred.push(resolve))
 const old=m.save(row);await Promise.resolve();row._materialFileIds=[200,201];const current=m.save(row);await Promise.resolve()
 A.equal(deferred.length,2);deferred[1]({data:[{id:'201',label:'new server 201'},{id:200,label:'new server 200'}]});await current
 deferred[0]({data:[{id:198,label:'stale server'}]});await old
 A.deepEqual(snap(row),[[201,200],['new server 201','new server 200']]);A.deepEqual(puts,[[198,199],[200,201]])
}
// Count entries in this exact resolver, not generic UI maps: file refs (old) vs positions (new).
async function profiles(front,after){
 const n=201,stats={n:0}
 const cases=[['head2',[1,2],2],['head8',[1,3,5,8],8],['mid',[89,101],101],['tail',[198,201],201],['absent',[205,1],201]]
 for(const [name,ids,limit] of cases){
  const seed=rows(n,'plain',stats,false),m=make(front,seed),row={id:17,_materialFileIds:ids,_materialFiles:[]}
  m.api.updateLessonContent=async()=>{};m.api.getLessonMaterials=async()=>({data:ids.map(id=>({id,label:'serv/'+id}))})
  const seen=new Set(),set=Map.prototype.set;let entries=0
  Map.prototype.set=function(k,v){
   if(typeof k==='string'&&+k>=1&&+k<=n&&(typeof v==='number'&&v===Number(k)-1||v&&typeof v==='object'&&v.label==='plain/'+k)){entries++;seen.add(this)}
   return set.call(this,k,v)
  }
  try{
   void m.options.value; const initial=stats.n;A.equal(initial,after?n:2*n);A.equal(m.allocations(),0);A.equal(entries,0);A.equal(seen.size,0);
   stats.n=0;await m.save(row);const cold=stats.n,work=entries;
   A.equal(cold,after?0:n);A.equal(work,after?limit:n);A.equal(seen.size,1)
   entries=stats.n=0;await m.save(row);A.equal(stats.n,0);A.equal(entries,0)
   if(name==='head2'){row._materialFileIds=[2,100];m.api.getLessonMaterials=async()=>({data:[{id:2},{id:100}]});await m.save(row);A.equal(stats.n,0);A.equal(entries,after?98:0);entries=0}
   console.log('PASS',after?'after':'before',name,'initial render file ID reads',initial,'no save index insertions/maps',0,0,'cold file IDs/entries',cold,work,'warm extra file IDs/entries',stats.n,entries)
  }finally{Map.prototype.set=set}
 }
 {
  let ids=0,labels=0;const files=Array.from({length:201},(_,i)=>({get id(){ids++;return i+1}, get originalName(){labels++;return 'F'+(i+1)}}))
  const m=make(front,files), row={_materialFileIds:[1,2,202],_materialFiles:[]}
  A.equal(m.allocations(),0);A.equal(m.names(row),'F1, F2, #202');A.deepEqual([ids,labels,m.allocations()],[201,2,2])
  console.log('PASS retained fallback-only library reads only two matched names; 201 file IDs, 2 existing maps, no options projection')
 }
 if(process.env.REQUIRE_ACTUAL_VUE==='1'){
  const files=[{id:'01',originalName:'leading',label:'leading'},{id:1,fileName:'one',label:'first'},{id:'1',originalName:'shadow',label:'shadow'},{id:2,label:'two'}]
  const m=make(front,files,true,true),row={id:17,_materialFiles:[],_materialFileIds:[1,2]}
  const written=[];m.api.updateLessonContent=async()=>{written.push(decode(row._materialFiles))};m.api.getLessonMaterials=async()=>({data:[{id:1,label:'server1'},{id:2,label:'server2'}]})
  A.deepEqual(m.options.value.map(x=>[x.label,x.value]),[['leading','01'],['one','1'],['shadow','1'],['#2','2']])
  await m.save(row);m.material.value[1].id=4;await m.save(row)
  m.material.value.splice(0,0,{id:'2',label:'two-new',originalName:'new 2'});await m.save(row)
  m.material.value.reverse();await m.save(row);A.deepEqual(written,[['first','two'],['shadow','two'],['shadow','two-new'],['shadow','two']]);console.log('PASS first hit, leading zero, name fallback, in-place id and unshift invalidation')
 }
}
;(async()=>{
 const partial=[{id:'200',label:'dup first'},{id:200,label:'dup last'},{id:'0198',label:'noncanonical'},{id:'7',label:'extra'}]
 const cases=[...[8,32,64].map(n=>({name:'dense-'+n,ids:Array.from({length:n},(_,i)=>202-n+i)})),{name:'one-first',ids:[1]},{name:'one-absent',ids:[700]},{name:'empty',ids:[]},{name:'not-ready',ids:[199,200],guard:true},{name:'write-fails',ids:['200',200,-1,0,'x',201,900],writeFail:true},{name:'partial-final-replace',ids:[198,200,199,900,'200'],responses:[[],false,partial],replace:true},{name:'read-fail-final-replace',ids:[199,200,201,999],responses:[false,[],false],replace:true},{name:'second-read-covers',ids:[200,201],responses:[[],[{id:201,label:'one'},{id:'200',label:'two'},{id:201,label:'three'}]]}]
 for(const s of cases){const a=await scenario(before,s),b=await scenario(after,s),{count:x,...ax}=a,{count:y,...by}=b;A.deepEqual(ax,by)
 if(s.name.startsWith('dense-')){A.equal(x,202);A.equal(y,0)}
 if(['one-first','one-absent','empty','not-ready'].includes(s.name))A.equal(x,y)
 console.log('PASS',s.name,'library file ID reads',x,'->',y,'network',b.trace.join(','),'waits',b.waits.join(','))}
 await profiles(before,false);await profiles(after,true);await latest(before);await latest(after);console.log('PASS old successful read after newer one cannot overwrite the newer result, PUTs and GETs stay independent')
})().catch(e=>{console.error(e);process.exitCode=1})
