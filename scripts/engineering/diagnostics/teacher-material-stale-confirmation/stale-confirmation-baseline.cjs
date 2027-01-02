// Diagnostic only. No app source mutation, external service or real account.
// Run with baseline frontend, adaptive frontend, standalone locked Vue dependency root.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),A=require('node:assert/strict')
const {stripTypeScriptTypes}=require('node:module'), [oldRoot,newRoot,vueRoot]=process.argv.slice(2)
const {ref,computed,version}=require(path.resolve(vueRoot,'node_modules/vue'));A.equal(version,'3.5.29')
const blobs=['76150427a589e585250e0031f67bc2fadbc01fba','462a1e983fd097fa5ca03ffb4dfe4048d7803c63']
const makers=[oldRoot,newRoot].map((root,i)=>{
 const b=fs.readFileSync(path.join(root,'src/features/teacher/views/CourseDetailView.vue')),blob=crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')
 A.equal(blob,blobs[i]); const s=b.toString(),part=(l,r)=>{const a=s.indexOf(l),z=s.indexOf(r,a);A(a>=0&&z>a);return s.slice(a,z)}
 const body=part('const materialSelectOptions = ','// Glass select options')+part('function firstMaterialById(','function onMaterialMultiChange(')+part(i?'function confirmedMaterialIds(':'const saveMaterials = ','// ---- Auto save')
 return new Function('materials','computed','canEditLessonMaterials','lessonApi','setTimeout',stripTypeScriptTypes(body)+'\nvoid materialSelectOptions.value;return {save:saveMaterials,names:materialNamesFor}')
})
const turn=()=>new Promise(r=>setImmediate(r)),row=(id,sel)=>({id,_materialFileIds:sel,_materialFiles:[]})
function setup(make,holdOldPut=false){
 const log=[],reads=[],timers=[],puts=[]
 const lib=[1,2,3,4].map(id=>({id,originalName:'Library '+id}))
 const api={updateLessonContent:async(id,p)=>{log.push('PUT'+id);puts.push([id,[...p.materialFileIds]])
     if(holdOldPut && puts.length===1)return new Promise(done=>{api.releasePut=done})},
   getLessonMaterials:id=>{log.push('GET'+id);return new Promise((resolve,reject)=>reads.push({id,resolve:rows=>resolve({data:rows}),reject:()=>reject(Error('read unavailable'))}))}}
 const x=make(ref(lib),computed,()=>true,api,(fn,ms)=>{A.equal(ms,220);timers.push(fn)})
 return {...x,api,log,puts,reads,timers}
}
const confirmedRows=()=>[{id:3,originalName:'New server 3'},{id:2,originalName:'New server 2'}]
async function rejectAt(x,index){A(x.reads[index],'missing GET '+index);x.reads[index].reject();await turn()}
async function retry(x){A.equal(x.timers.length,1);x.timers.shift()();await turn()}
async function latest(x,r){
 r._materialFileIds=[2,3];const p=x.save(r);await turn();x.reads.at(-1).resolve(confirmedRows());await p
 A.deepEqual(r._materialFileIds,[3,2]);A.equal(x.names(r),'New server 3, New server 2')
}
async function finalRead(make,kind){
 const x=setup(make),r=row(17,[1]),old=x.save(r);await turn()
 await rejectAt(x,0);await retry(x);await rejectAt(x,1);await retry(x)
 A.equal(x.reads.length,3);await latest(x,r)
 if(kind==='late-success')x.reads[2].resolve([{id:1,originalName:'Old server 1'}]);else x.reads[2].reject()
 await old;A.deepEqual(r._materialFileIds,[3,2])
 const names=x.names(r),labels=r._materialFiles.map(f=>f.originalName)
 A.deepEqual(x.log,['PUT17','GET17','GET17','GET17','PUT17','GET17'])
 if(kind==='late-success'){A.equal(names,'New server 3, New server 2');A.deepEqual(labels,['New server 3','New server 2'])}
 else {A.equal(names,'Library 3, Library 2');A.deepEqual(labels,['Library 1'])}
 return {kind,traffic:x.log,ids:r._materialFileIds,storedLabels:labels,unreadyLibraryDisplay:names}
}
async function midRead(make,mode){
 const x=setup(make,mode==='old-put-pending'),r=row(17,[1]),old=x.save(r);await turn()
 if(mode==='sleep-pending'){x.reads[0].resolve([]);await turn();A.equal(x.timers.length,1)}
 await latest(x,r)
 if(mode==='old-put-pending'){x.api.releasePut();await turn()}
 else {
   if(mode==='stale-read-error'){x.reads[0].reject();await turn()}
   await retry(x)
 }
 // Existing baseline still issued an obsolete GET. A successful stale GET does not mutate the new display.
 const n=mode==='old-put-pending'?2:3;A.equal(x.reads.length,n)
 x.reads.at(-1).resolve([{id:1,originalName:'Stale 1'}]);await old
 A.equal(x.names(r),'New server 3, New server 2')
 return {kind:mode,traffic:x.log,obsoleteReads:1,unreadyLibraryDisplay:x.names(r)}
}
async function crossRow(make){
 const x=setup(make),a=row(17,[1]),b=row(18,[2,3]),old=x.save(a);await turn()
 await rejectAt(x,0);await retry(x);await rejectAt(x,1);await retry(x)
 await latest(x,b);x.reads[2].reject();await old
 A.deepEqual(a._materialFileIds,[1]);A.equal(x.names(a),'Library 1');A.equal(x.names(b),'New server 3, New server 2')
 return {kind:'other-lesson valid final fallback',traffic:x.log,lesson17:x.names(a),lesson18:x.names(b)}
}
;(async()=>{let previous
 for(const [i,make] of makers.entries()){
  const out=[await finalRead(make,'late-success'),await finalRead(make,'late-error')]
  for(const k of ['stale-read-error','sleep-pending','old-put-pending'])out.push(await midRead(make,k))
  out.push(await crossRow(make))
  console.log('Source',blobs[i],'Vue',version)
  for(const o of out)console.log(JSON.stringify(o))
  if(previous)A.deepEqual(out,previous);previous=out
 }
 console.log('Observed six identical scenarios per tree. Diagnostic confirms the existing stale-failure behavior, not a fix.')
})().catch(e=>{console.error(e);process.exitCode=1})
