// Windows S3, adapted from Android 2.2.0 c9979b0 cloudHistory.js.
// 文件名保留旧客户端的时间排序前缀。随机安装标识与硬件、账号和昵称无关。
export const OWNER='uta-cloud-owner-v1'
const DAY=86400000
const pattern=/^UTA4?-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-([aw][0-9a-f]{32})-[0-9a-f]{8}\.uta-backup$/
export const sourceId=name=>pattern.exec(name)?.[1]||''
export const strongTag=tag=>typeof tag==='string'&&/^"[\x21\x23-\x7e]{1,200}"$/.test(tag)
export function ownerId(storage,create=false){
  const saved=storage.getItem(OWNER)
  if(/^w[0-9a-f]{32}$/.test(saved))return saved
  if(!create)return ''
  const id='w'+crypto.randomUUID().replace(/-/g,'')
  storage.setItem(OWNER,id)
  return id
}
export function deviceLabel(name,id){
  const source=sourceId(name)
  if(!source)return '旧版或未知设备'
  return source===id?'本机':(source.startsWith('w')?'Windows · ':'安卓 · ')+source.slice(1,7)
}
// 回执仅留在原设备。其他账号、旧快照、丢失回执和未验证上传一律不纳入清理。
const key=c=>'uta-cloud-receipts-v1:'+JSON.stringify([new URL(c.url).href.replace(/\/+$/,''),c.username])
export function receipts(config,storage){
  try{
    const value=JSON.parse(storage.getItem(key(config)))
    if(value&&typeof value==='object'&&!Array.isArray(value))return value
  }catch{/* 损坏时按没有清理权限处理 */}
  return {}
}
export function remember(config,storage,name,receipt){
  const all=receipts(config,storage)
  if(receipt)all[name]=receipt
  else delete all[name]
  storage.setItem(key(config),JSON.stringify(all))
}
export function keepCount(config){
  const n=config.keepRecent
  return Number.isInteger(n)&&n>=1&&n<=100?n:10
}
const sum=files=>files.reduce((n,f)=>n+(Number.isSafeInteger(f.size)&&f.size>0?f.size:0),0)
export function isNutstore(config){
  try{
    const url=new URL(config.url)
    return url.origin==='https://dav.jianguoyun.com'&&!url.username&&!url.password&&!url.search&&!url.hash
  }catch{return false}
}
export const nutstoreMode=c=>isNutstore(c)&&(c.nutstorePrune===undefined||c.nutstorePrune===true)
const bare=tag=>typeof tag==='string'&&/^[A-Za-z0-9._:+-]{1,200}$/.test(tag)
export function matchingVersion(tag,raw,config){
  if(strongTag(raw))return tag===raw || (bare(tag)&&raw==='"'+tag+'"')
  return nutstoreMode(config)&&bare(raw)&&tag===raw
}
export function historyBytes(files){
  const sizes={v3:0,v4:0,catalog:0,cover:0,avatar:0,audio:0}
  for(const [name,file] of new Map(files.map(f=>[f.name,f]))){
    const kind=/^_uta-(catalog|cover|avatar|audio)-/.exec(name)?.[1] || (name.startsWith('UTA4-')?'v4':'v3')
    sizes[kind]+=sum([file])
  }
  return sizes
}
function matches(f,r,config){
  return r?.verified===true&&!r.quarantined&&r.size===f.size&&Number.isSafeInteger(f.size)&&f.size>0&&matchingVersion(f.etag,r.etag,config)&&
    /^[a-f0-9]{64}$/.test(r.sha256)&&Number.isFinite(Date.parse(f.modified))
}
// Other installations are never eligible for local rotation. Selection is transient.
const legacy=/^UTA-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9]{8}\.uta-backup$/
export function selectableSources(files,config,storage,pending){
  const groups=new Map(), owner=ownerId(storage), all=receipts(config,storage)
  if(!owner || new Set(files.map(f=>f.name)).size!==files.length)return groups
  for(const f of files){
    const id=sourceId(f.name)||(legacy.test(f.name)?'legacy':'')
    if(!id||id===owner||Object.hasOwn(all,f.name)||pending===f.name||
      !matchingVersion(f.etag,f.etag,config)||!Number.isSafeInteger(f.size)||f.size<=0||
      f.size>(f.name.startsWith('UTA4-')?33:500)*1024*1024||!(Date.parse(f.modified)>0)||
      Date.parse(f.modified)>Date.now()+300000)continue
    if(!groups.has(id))groups.set(id,[])
    groups.get(id).push(f)
  }
  return groups
}
export const listingKey=items=>JSON.stringify(items.map(({name,size,modified,etag})=>[name,size,modified,etag]).sort((a,b)=>a[0].localeCompare(b[0])))
// 最近 N 份 + 最近 7 天每天一份 + 30 天内每周一份。使用 UTC 自然日及周一开始的周。
export function historyPlan(files,config,storage,now=Date.now()){
  const owner=ownerId(storage),all=receipts(config,storage)
  const mine=files.filter(f=>owner&&sourceId(f.name)===owner)
    .sort((a,b)=>Date.parse(b.modified)-Date.parse(a.modified)||b.name.localeCompare(a.name))
  const formats=new Set(),days=new Set(),weeks=new Set(),remove=[],pinned=new Set()
  // 隔离仅用于明确提示，不改变云端文件。
  const quarantined=new Set(files.filter(f=>all[f.name]?.quarantined).map(f=>f.name))
  const devices=new Map()
  for(const f of files){
    const id=sourceId(f.name),prev=devices.get(id)
    devices.set(id,{label:deviceLabel(f.name,owner),count:(prev?.count||0)+1,
      latest:Math.max(prev?.latest||0,Date.parse(f.modified)||0)})
  }
  const latest=mine[0]
  // 条目重复、最新版本无法确认或时间异常时不猜测；旧备份仍可预览。
  const safe=latest&&matches(latest,all[latest.name],config)&&new Set(files.map(f=>f.name)).size===files.length&&
    files.every(f=>Number.isFinite(Date.parse(f.modified))&&Date.parse(f.modified)>0&&Date.parse(f.modified)<=now+300000)
  const verified=mine.filter(f=>matches(f,all[f.name],config))
  for(const [i,f] of verified.entries()){
    const time=Date.parse(f.modified),day=Math.floor(time/DAY),week=Math.floor((day+3)/7)
    const format=f.name.startsWith('UTA4-')?4:3
    const periodic=!nutstoreMode(config)&&((now-time<7*DAY&&!days.has(day))||(now-time<30*DAY&&!weeks.has(week)))
    const keep=i<keepCount(config)||!formats.has(format)||periodic
    formats.add(format)
    days.add(day);weeks.add(week)
    if(all[f.name].pinned)pinned.add(f.name)
    else if(safe&&!keep)remove.push(f)
  }
  return {owner,devices:[...devices.values()],latest,safe:!!safe,quarantined,pinned,verified,remove,
    total:sum(files),bytes:sum(remove)}
}
// 删除必须基于重新读取的目录，手动确认之后出现的候选项留到下次。自动清理每批最多十份。
export async function pruneHistory({config,storage,list,verify,remove,active,expected,requiredLatest,confirmRemoval=false,now=Date.now()}){
  const files=await list()
  const plan=historyPlan(files,config,storage,now)
  const targets=expected?plan.remove:plan.remove.slice(0,10)
  // 目录可能延迟更新。新提交尚未出现在首位时，绝不能用旧快照替代它来授权清理。
  if(requiredLatest&&plan.latest?.name!==requiredLatest){
    if(expected)throw Error('备份列表已变化，请重新确认。')
    return 0
  }
  if(expected&&JSON.stringify(targets)!==JSON.stringify(expected))throw Error('清理范围已变化，请刷新后再确认。')
  if(!targets.length||!active())return 0
  const latest=plan.latest,all=receipts(config,storage)
  await verify(latest,all[latest.name])
  const relisted=await list()
  const signature=listingKey
  if(signature(files)!==signature(relisted))throw Error('云目录已变化，已停止清理。')
  const fresh=historyPlan(relisted,config,storage,now)
  if(!fresh.safe||fresh.latest.name!==latest.name||fresh.latest.etag!==latest.etag)throw Error('最新备份有变化，已停止清理。')
  let count=0, remaining=relisted
  for(const f of targets){
    try{
      const receipt=receipts(config,storage)[f.name]
      const current=historyPlan(remaining,config,storage,now)
      if(!active()||!matches(f,receipt,config)||receipt.pinned||current.owner!==plan.owner||
        !current.remove.some(x=>x.name===f.name&&x.etag===f.etag))throw Error('授权或备份列表已变化。')
      await remove(f,plan.owner,receipt)
      const after=remaining.filter(x=>x.name!==f.name)
      if(confirmRemoval||nutstoreMode(config)){
        remaining=await list()
        if(signature(remaining)!==signature(after))throw Error('删除结果未确认或目录已变化。')
      }else remaining=after
      count++
      remember(config,storage,f.name,null)
    }catch(e){throw Object.assign(Error('已确认清理 '+count+' 份，清理停止。'+e.message),{confirmed:count})}
  }
  return count
}

export function snapshotName(storage,compact=false) {
  return (compact?'UTA4-':'UTA-')+new Date().toISOString().replace(/[:.]/g,'-')+'-'+ownerId(storage,true)+'-'+crypto.randomUUID().slice(0,8)+'.uta-backup'
}
export function setPinned(config,file,pinned,storage=localStorage){
  const receipt=receipts(config,storage)[file.name]
  if(!ownerId(storage)||sourceId(file.name)!==ownerId(storage)||!matches(file,receipt,config))throw Error('请重新读取备份列表。')
  remember(config,storage,file.name,{...receipt,pinned:!!pinned})
}

