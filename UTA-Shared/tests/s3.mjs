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

// 模拟坚果云返回裸版本。数据只在内存中，测试适配器不得请求网络。
const scoped={...config,url:'https://dav.jianguoyun.com/dav/synthetic/',nutstorePrune:true}
let synthetic=files.slice(0,5).map(f=>({...f,etag:f.etag.slice(1,-1)}))
for(const f of synthetic)remember(scoped,storage,f.name,{verified:true,etag:f.etag,size:f.size,sha256:'a'.repeat(64),pinned:f.name===files[1].name})
// 官方坚果云未设置时也使用兼容规则，明确关闭仍走严格模式。
const implicit={url:scoped.url,username:scoped.username,keepRecent:scoped.keepRecent}
const preview=historyPlan(synthetic,scoped,storage,now)
assert.deepEqual(historyPlan(synthetic,implicit,storage,now).remove,preview.remove)
assert.deepEqual(preview.remove.map(f=>f.name),[files[2].name,files[0].name])
for(const patch of [{nutstorePrune:false},{nutstorePrune:'true'}]){
  assert.equal(historyPlan(synthetic,{...scoped,...patch},storage,now).remove.length,0)
}
const read=async()=>synthetic
await assert.rejects(pruneHistory({...request,config:scoped,list:read,verify:async()=>{},remove:async()=>{}}))
assert.equal(await pruneHistory({...request,config:scoped,list:read,verify:async()=>{},
  remove:async f=>{synthetic=synthetic.filter(x=>x.name!==f.name)}}),2)
assert.deepEqual(synthetic.map(f=>f.name),[files[1],files[3],files[4]].map(f=>f.name))
console.log('S3 兼容清理通过，默认兼容与手动关闭、保留标记、删除后目录确认')

// 同一份模拟目录对照自动上限和手动保留数。旧 v3 虽不在最近十份内，仍受格式保护。
for(const manual of [false,true]){
  const scope={url:scoped.url,username:'batch-'+manual,autoPrune:true}
  const snapshots=Array.from({length:27},(_,i)=>{
    const prefix=i===0?'UTA-':'UTA4-'
    const name=prefix+'2026-12-16T10-01-'+String(i).padStart(2,'0')+'-000Z-'+owner+'-12345678.uta-backup'
    const etag='batch-'+i
    remember(scope,storage,name,{verified:true,etag,size:128,sha256:'a'.repeat(64)})
    return {name,etag,size:128,modified:new Date(now-(60-i)*1000).toUTCString()}
  })
  let items=[...snapshots,files[5],files[6]]
  const candidates=historyPlan(items,scope,storage,now).remove
  assert.deepEqual(candidates.map(f=>f.name),snapshots.slice(1,17).reverse().map(f=>f.name))
  const total=await pruneHistory({...request,config:scope,list:async()=>items,verify:async()=>{},
    confirmRemoval:true,remove:async f=>{items=items.filter(item=>item.name!==f.name)},
    ...(manual?{expected:candidates}:{requiredLatest:snapshots.at(-1).name})})
  assert.equal(total,manual?16:10)
  assert.deepEqual(items,[snapshots[0],...snapshots.slice(1,manual?1:7),...snapshots.slice(17),files[5],files[6]])
}
console.log('PASS S3 混合版本保护、自动上限与手动全量确认')
