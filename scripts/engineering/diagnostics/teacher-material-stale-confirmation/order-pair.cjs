// Offline normal teacher saves. Real code + pinned Vue; only API settlement order and the 220 ms timers are controlled.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),A=require('node:assert/strict')
const {stripTypeScriptTypes}=require('node:module'), [oldRoot,newRoot,vueRoot]=process.argv.slice(2)
const {ref,computed,version}=require(path.resolve(vueRoot,'node_modules/vue'));A.equal(version,'3.5.29')
const blobs=['462a1e983fd097fa5ca03ffb4dfe4048d7803c63','277c2f04d2472b8a06ac6d2eaad15df9de0d5e6a']
const make=[oldRoot,newRoot].map((root,i)=>{
 const b=fs.readFileSync(path.join(root,'src/features/teacher/views/CourseDetailView.vue')),h=crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')
 A.equal(h,blobs[i]);const s=b.toString(),slice=(l,r)=>{const a=s.indexOf(l),z=s.indexOf(r,a);A(a>=0&&z>a);return s.slice(a,z)}
 const src=slice('const materialSelectOptions = ','// Glass select options')+slice('function firstMaterialById(','function onMaterialMultiChange(')+slice('function confirmedMaterialIds(','// ---- Auto save')
 return new Function('materials','computed','canEditLessonMaterials','lessonApi','setTimeout','console',stripTypeScriptTypes(src)+'\nvoid materialSelectOptions.value;return {save:saveMaterials,names:materialNamesFor}')
})
const turn=()=>new Promise(r=>setImmediate(r)),mkRow=(id=17,ids=[1])=>({id,_materialFileIds:ids,_materialFiles:[]})
const newer=[{id:3,originalName:'Server 3'},{id:2,originalName:'Server 2'}],labels=xs=>xs.map(x=>x.originalName)
function world(i){const log=[],gets=[],puts=[],timers=[],waits=[],errors=[],control={hold:false}
 const api={updateLessonContent:async(id,p)=>{log.push('PUT'+id);const q={id,ids:[...p.materialFileIds]};puts.push(q)
   if(control.hold)return new Promise((res,rej)=>Object.assign(q,{ok:res,err:()=>rej(Error('synthetic PUT failure'))}))},
   getLessonMaterials:async id=>{log.push('GET'+id);return new Promise((res,rej)=>gets.push({id,ok:rows=>res({data:rows}),err:()=>rej(Error('synthetic GET failure'))}))}}
 const lib=ref([1,2,3].map(id=>({id,originalName:'Library '+id})))
 let allowed=true
 const methods=make[i](lib,computed,()=>allowed,api,(fn,ms)=>{A.equal(ms,220);timers.push(fn);waits.push(ms)},{error:msg=>errors.push(msg)})
 return {log,gets,puts,timers,waits,errors,control,lib,...methods,setAllowed:v=>{allowed=v}}
}
async function sleepDone(w){A.equal(w.timers.length,1);w.timers.shift()();await turn()}
async function acceptNew(w,row){
 row._materialFileIds=[2,3];const p=w.save(row);await turn();w.gets.at(-1).ok(newer);await p
 A.deepEqual(row._materialFileIds,[3,2]);A.deepEqual(labels(row._materialFiles),labels(newer));A.equal(w.names(row),'Server 3, Server 2')
}
async function oldFinal(w){const row=mkRow(),promise=w.save(row);await turn()
 for(let j=0;j<2;j++){A.equal(w.gets.length,j+1);w.gets[j].err();await turn();await sleepDone(w)}
 A.equal(w.gets.length,3);return {row,promise}}
async function scenario(i,kind){
 const w=world(i),fixed=i===1,r=mkRow()
 if(kind==='stale-third-success'||kind==='stale-third-error'||kind==='different-lesson'){
  const {row,promise}=await oldFinal(w),b=kind==='different-lesson'?mkRow(18):row
  await acceptNew(w,b)
  if(kind==='stale-third-success')w.gets[2].ok([{id:1,originalName:'Old server'}]);else w.gets[2].err()
  await promise
  A.equal(w.gets.length,4);A.deepEqual(w.waits,[220,220])
  if(kind==='different-lesson'){
   A.deepEqual(row._materialFileIds,[1]);A.equal(w.names(row),'Library 1');A.equal(w.names(b),'Server 3, Server 2')
  }else{
   A.deepEqual(row._materialFileIds,[3,2])
   A.deepEqual(labels(row._materialFiles),kind==='stale-third-error'&&!fixed?['Library 1']:labels(newer))
   A.equal(w.names(row),kind==='stale-third-error'&&!fixed?'Library 3, Library 2':'Server 3, Server 2')
  }
 }else if(['stale-first-error','sleep-after-partial','sleep-after-error','late-old-put','different-row-object-same-id'].includes(kind)){
  const late=kind==='late-old-put',sleep=kind.startsWith('sleep-')
  w.control.hold=late;const a=w.save(r);await turn();w.control.hold=false
  if(sleep){if(kind==='sleep-after-error')w.gets[0].err();else w.gets[0].ok([]);await turn();A.equal(w.timers.length,1)}
  const b=kind==='different-row-object-same-id'?mkRow('17'):r;await acceptNew(w,b)
  if(late){w.puts[0].ok();await turn()}
  else if(sleep){await sleepDone(w)}
  else {w.gets[0].err();await turn();if(!fixed)await sleepDone(w);else A.deepEqual(w.timers,[])}
  if(!fixed)w.gets.at(-1).ok([{id:1,originalName:'Old server'}]);await a
  A.equal(w.gets.length,(late?1:2)+(fixed?0:1));A.equal(w.waits.length,sleep?1:(!late&&!fixed?1:0))
  A.equal(w.names(b),'Server 3, Server 2')
 }else if(kind==='late-old-put-rejected'){
  w.control.hold=true;const a=w.save(r);await turn();w.control.hold=false;await acceptNew(w,r)
  w.puts[0].err();await a;A.equal(w.gets.length,1);A.equal(w.waits.length,0);A.deepEqual(w.errors,['保存资料失败']);A.equal(w.names(r),'Server 3, Server 2')
 }else if(kind==='new-write-rejected-then-old-success'){
  const first=w.save(r);await turn();r._materialFileIds=[2,3]
  w.control.hold=true;const newSave=w.save(r);await turn();w.puts[1].err();await newSave
  w.gets[0].ok([{id:1,originalName:'Old 1'}]);await first
  A.equal(w.gets.length,1);A.equal(w.waits.length,0);A.equal(w.errors.length,1);A.deepEqual(r._materialFileIds,[2,3]);A.equal(w.names(r),'Library 2, Library 3')
 }else if(kind==='current-final-error'||kind==='current-second-covered'){
  const p=w.save(r);await turn();w.gets[0].err();await turn();await sleepDone(w)
  if(kind==='current-final-error'){w.gets[1].ok([]);await turn();await sleepDone(w);w.gets[2].err();await p;A.equal(w.gets.length,3);A.equal(w.waits.length,2);A.equal(w.names(r),'Library 1')}
  else {w.gets[1].ok([{id:1,originalName:'Current server'}]);await p;A.equal(w.gets.length,2);A.equal(w.waits.length,1);A.equal(w.names(r),'Current server')}
 }else if(kind==='library-refresh-while-current'){
  const p=w.save(r);await turn();w.setAllowed(false);w.gets[0].err();await turn();await sleepDone(w);w.gets[1].ok([{id:1,originalName:'Current server'}]);await p
  A.equal(w.gets.length,2);A.equal(w.waits.length,1);A.equal(w.names(r),'Current server')
 }else throw Error('unknown case '+kind)
 if(!kind.includes('rejected'))A.deepEqual(w.errors,[])
 A.deepEqual(w.timers,[]);console.log('PASS',fixed?'candidate':'baseline',kind,w.log.join(' '),'waits',w.waits.join(',')||'none')
}
const cases=['stale-third-success','stale-third-error','different-lesson','stale-first-error','sleep-after-partial','sleep-after-error','late-old-put','different-row-object-same-id','late-old-put-rejected','new-write-rejected-then-old-success','current-final-error','current-second-covered','library-refresh-while-current']
;(async()=>{for(const i of [0,1]){console.log('Exact blob',blobs[i],'Vue',version)
 for(const k of cases){const timer=new AbortController();try{
  await Promise.race([scenario(i,k),new Promise((_,rej)=>{const t=setTimeout(()=>rej(Error('stuck: '+k)),3500);timer.signal.addEventListener('abort',()=>clearTimeout(t),{once:true})})])
 }finally{timer.abort()}}}
 console.log('Verified',cases.length,'baseline and',cases.length,'candidate cases')})().catch(e=>{console.error(e);process.exitCode=1})
