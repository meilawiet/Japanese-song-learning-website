// 只用合成目录，适配器必须调用客户端的真实规则。禁止在此处访问云盘。
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
const target=process.argv[2]
if(!target)throw Error('传入 android 或 Windows 测试适配模块路径')
const load=f=>import(pathToFileURL(resolve(f)))
const {historyPlan,remember,pruneHistory,ownerId}=await load(target==='android'?'src/lib/cloudHistory.js':target)
const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}
const owner=ownerId(storage,true)
assert.match(owner,target==='android'?/^a[0-9a-f]{32}$/:/^w[0-9a-f]{32}$/)
const config={url:'https://example.org/uta/',username:'demo',keepRecent:2}
const now=Date.UTC(2026,11,16,12)
const files=[1,2,3,4,5,6].map(i=>{
  const source=i===6?(target==='android'?'w':'a')+'1'.repeat(32):owner
  const name='UTA-2026-12-16T10-00-0'+i+'-000Z-'+source+'-0000000'+i+'.uta-backup'
  const etag='"t'+i+'"'
  remember(config,storage,name,{size:128,etag,verified:true,sha256:'a'.repeat(64),pinned:i===2})
  return {name,size:128,etag,modified:new Date(now+i*1000-3600000).toUTCString()}
})
files.push({name:'UTA-legacy.uta-backup',size:128,modified:new Date(now).toUTCString()})
const plan=historyPlan(files,config,storage,now)
assert.deepEqual(plan.remove.map(f=>f.name),[files[2].name,files[0].name])
const removed=[]
const request={config,storage,now,list:async()=>files,active:()=>true,remove:async f=>removed.push(f.name)}
await assert.rejects(pruneHistory({...request,verify:async()=>{throw Error('offline')}}))
assert.equal(removed.length,0)
const tag=files[4].etag
files[4].etag='W/"old"'
assert.equal(historyPlan(files,config,storage,now).remove.length,0)
files[4].etag=tag
assert.equal(await pruneHistory({...request,verify:async()=>{},expected:plan.remove}),2)
assert.deepEqual(removed,plan.remove.map(f=>f.name))
console.log('S3 通过：来源隔离、保留策略、回读失败、弱版本与条件清理')
