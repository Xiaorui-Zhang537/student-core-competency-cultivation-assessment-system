// Run the same synthetic direct-detail smoke against two exact builds. This checkpoint is intentionally
// RED for the desired fixed detail behavior: passing only proves that the previous defect is unchanged.
const assert=require('node:assert/strict'),path=require('node:path'),{spawnSync}=require('node:child_process')
const dirs=process.argv.slice(2);assert.equal(dirs.length,2,'usage: node post_pr8_notification_inherited_detail.cjs BASE_DIST CANDIDATE_DIST')
const script=path.join(__dirname,'post_pr8_notification_inherited_detail_probe.cjs')
const expected=['late-success','recover'].map(mode=>({mode,path:'/student/notifications/202',detail:['201','202'],title:'Fixture 201',body:'Body 201',retry:0,writes:0,pageErrors:0}))
let baseline
for(const [i,dir] of dirs.entries()){
 const label=i?'candidate':'baseline',result=spawnSync(process.execPath,[script,dir,'inherited-current','--smoke'],{encoding:'utf8',timeout:150000})
 process.stdout.write(label+' '+result.stdout);if(result.stderr)process.stderr.write(result.stderr)
 if(result.error)throw result.error
 assert.equal(result.status,0,label+' direct-detail smoke exited with nonzero status')
 const rows=result.stdout.split(/\r?\n/).filter(x=>x.startsWith('INHERITED_DETAIL ')).map(x=>JSON.parse(x.slice('INHERITED_DETAIL '.length)))
 assert.deepEqual(rows,expected,label+' did not match the known exact stale-detail signature')
 if(i)assert.deepEqual(rows,baseline);else baseline=rows
}
console.log('UNCHANGED INHERITED DEFECT (not fixed): direct /202 displays /201 after delayed 201 or failed 202; normal selection/receipt checks are separate.')
