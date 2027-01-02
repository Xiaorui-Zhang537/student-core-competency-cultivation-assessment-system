// Paired exact source test: the component's unmodified async save handler and first-hit index.
// Synthetic library, PUT, GET and timer only. Hosted run uses the installed, locked Vue runtime.
const fs=require('node:fs'),p=require('node:path'),A=require('node:assert/strict'),{stripTypeScriptTypes}=require('node:module')
const [before,after]=process.argv.slice(2,4)
const fallbackVue={shallowRef(value){return {value}},computed(get){let data,last;return {get value(){const snap=fallbackVue.current.value;if(snap!==last){data=get();last=snap}return data}}}}
function make(front,initial,allowed=true){
 const src=fs.readFileSync(p.join(front,'src/features/teacher/views/CourseDetailView.vue'),'utf8')
 const take=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);A(i>=0&&j>i);return src.slice(i,j)}
 const extract=take('function firstMaterialById(','function materialNamesFor(' )+take('const saveMaterials = ','// ---- Auto save')
 const runtime=fs.existsSync(p.join(front,'node_modules/vue/package.json'))?require(p.resolve(front,'node_modules/vue')):fallbackVue
 if(process.env.REQUIRE_ACTUAL_VUE==='1')A.notEqual(runtime,fallbackVue)
 const material=runtime.shallowRef(initial);fallbackVue.current=material
 let api={};const waits=[],events=[]
 const save=new Function('materials','computed','canEditLessonMaterials','lessonApi','setTimeout','console',
   stripTypeScriptTypes(extract)+'\nreturn saveMaterials')(material,runtime.computed,()=>allowed,api,(fn,ms)=>{waits.push(ms);queueMicrotask(fn)}, {error:()=>events.push('write error')})
 return {save,material,api,waits,events}
}
const label=(id,tag)=>tag+'/'+id
const rows=(size,tag,stats,dup=true)=>{const result=Array.from({length:size},(_,i)=>{const id=i+1;return {get id(){stats.n++;return id%2===0?String(id):id},label:label(id,tag)}});if(dup)result.push({get id(){stats.n++;return String(size-1)},label:'shadow'});return result}
const normalize=x=>[...new Set(x.map(Number).filter(v=>!isNaN(v)&&v>0))]
const decode=xs=>xs.map(x=>x.label)
const snap=r=>[[...r._materialFileIds],decode(r._materialFiles)]
async function scenario(front,spec){
 const n=201,stats={n:0},ids=spec.ids,uniq=normalize(ids),fresh=spec.replace
 const m=make(front,rows(n,'old',stats),!spec.guard),row={id:17,_materialFileIds:ids.slice(),_materialFiles:[{label:'initial'}]}
 const sent=[],trace=[];let optimistic,reads=0;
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
;(async()=>{
 const partial=[{id:'200',label:'dup first'},{id:200,label:'dup last'},{id:'0198',label:'noncanonical'},{id:'7',label:'extra'}]
 const cases=[...[8,32,64].map(n=>({name:'dense-'+n,ids:Array.from({length:n},(_,i)=>202-n+i)})),{name:'one-first',ids:[1]},{name:'one-absent',ids:[700]},{name:'empty',ids:[]},{name:'not-ready',ids:[199,200],guard:true},{name:'write-fails',ids:['200',200,-1,0,'x',201,900],writeFail:true},{name:'partial-final-replace',ids:[198,200,199,900,'200'],responses:[[],false,partial],replace:true},{name:'read-fail-final-replace',ids:[199,200,201,999],responses:[false,[],false],replace:true},{name:'second-read-covers',ids:[200,201],responses:[[],[{id:201,label:'one'},{id:'200',label:'two'},{id:201,label:'three'}]]}]
 for(const s of cases){const a=await scenario(before,s),b=await scenario(after,s),{count:x,...ax}=a,{count:y,...by}=b;A.deepEqual(ax,by)
 if(s.name.startsWith('dense-')){A(x>=s.ids.length*(201-s.ids.length));A.equal(y,202)}
 if(['one-first','one-absent','empty','not-ready'].includes(s.name))A.equal(x,y)
 console.log('PASS',s.name,'library file ID reads',x,'->',y,'network',b.trace.join(','),'waits',b.waits.join(','))}
 await latest(before);await latest(after);console.log('PASS old successful read after newer one cannot overwrite the newer result, PUTs and GETs stay independent')
})().catch(e=>{console.error(e);process.exitCode=1})
