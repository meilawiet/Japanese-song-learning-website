// 文件名保留旧客户端的时间排序前缀。随机安装标识与硬件、账号和昵称无关。
const OWNER='uta-cloud-owner-v1'
const DAY=86400000
const pattern=/^UTA-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-([aw][0-9a-f]{32})-[0-9a-f]{8}\.uta-backup$/
export const sourceId=name=>pattern.exec(name)?.[1]||''
export const strongTag=tag=>typeof tag==='string'&&/^"[\x21\x23-\x7e]{1,200}"$/.test(tag)
export function ownerId(storage,create=false){
  const saved=storage.getItem(OWNER)
  if(/^a[0-9a-f]{32}$/.test(saved))return saved
  if(!create)return ''
  const id='a'+crypto.randomUUID().replace(/-/g,'')
  storage.setItem(OWNER,id)
  return id
}
export function deviceLabel(name,id){
  const source=sourceId(name)
  if(!source)return '旧版或未知设备'
  return source===id?'本机':(source.startsWith('w')?'Windows · ':'安卓 · ')+source.slice(1,7)
}
// 回执仅留在原设备。其他账号、旧快照、丢失回执和未验证上传一律不纳入清理。
const key=c=>'uta-cloud-receipts-v1:'+JSON.stringify([c.url.replace(/\/+$/,''),c.username])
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
  const n=Number(config.keepRecent)
  return Number.isInteger(n)&&n>=1&&n<=100?n:5
}
const sum=files=>files.reduce((n,f)=>n+(Number.isSafeInteger(f.size)&&f.size>0?f.size:0),0)
function matches(f,r){
  return r?.verified===true&&r.size===f.size&&f.size>0&&strongTag(f.etag)&&r.etag===f.etag&&
    /^[a-f0-9]{64}$/.test(r.sha256)&&Number.isFinite(Date.parse(f.modified))
}
// 最近 N 份 + 最近 7 天每天一份 + 30 天内每周一份。使用 UTC 自然日及周一开始的周。
export function historyPlan(files,config,storage,now=Date.now()){
  const owner=ownerId(storage),all=receipts(config,storage)
  const mine=files.filter(f=>owner&&sourceId(f.name)===owner)
    .sort((a,b)=>Date.parse(b.modified)-Date.parse(a.modified)||b.name.localeCompare(a.name))
  const days=new Set(),weeks=new Set(),remove=[],pinned=new Set()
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
  const safe=latest&&matches(latest,all[latest.name])&&new Set(files.map(f=>f.name)).size===files.length&&
    mine.every(f=>Number.isFinite(Date.parse(f.modified))&&Date.parse(f.modified)<=now+300000)
  const verified=mine.filter(f=>matches(f,all[f.name]))
  for(const [i,f] of verified.entries()){
    const time=Date.parse(f.modified),day=Math.floor(time/DAY),week=Math.floor((day+3)/7)
    const keep=i<keepCount(config)||(now-time<7*DAY&&!days.has(day))||(now-time<30*DAY&&!weeks.has(week))
    days.add(day);weeks.add(week)
    if(all[f.name].pinned)pinned.add(f.name)
    else if(safe&&!keep)remove.push(f)
  }
  return {owner,devices:[...devices.values()],latest,safe:!!safe,quarantined,pinned,verified,remove,
    total:sum(files),bytes:sum(remove)}
}
// 删除必须基于重新读取的目录，手动确认之后出现的候选项留到下次。每批最多十份。
export async function pruneHistory({config,storage,list,verify,remove,active,expected,requiredLatest,now=Date.now()}){
  const plan=historyPlan(await list(),config,storage,now)
  const targets=plan.remove.slice(0,10)
  // 目录可能延迟更新。新提交尚未出现在首位时，绝不能用旧快照替代它来授权清理。
  if(requiredLatest&&plan.latest?.name!==requiredLatest)return 0
  if(!targets.length||!active())return 0
  if(expected&&JSON.stringify(targets)!==JSON.stringify(expected))throw Error('清理范围已变化，请刷新后再确认。')
  const latest=plan.latest,all=receipts(config,storage)
  await verify(latest,all[latest.name])
  const fresh=historyPlan(await list(),config,storage,now)
  if(!fresh.safe||fresh.latest.name!==latest.name||fresh.latest.etag!==latest.etag)throw Error('最新备份有变化，已停止清理。')
  let count=0
  for(const f of targets){
    const receipt=receipts(config,storage)[f.name]
    if(!active()||!matches(f,receipt)||receipt.pinned||!fresh.remove.some(x=>x.name===f.name&&x.etag===f.etag))break
    await remove(f,plan.owner,receipt)
    remember(config,storage,f.name,null)
    count++
  }
  return count
}
