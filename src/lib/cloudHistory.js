// 文件名保留旧客户端的时间排序前缀。随机安装标识与硬件、账号和昵称无关。
const OWNER='uta-cloud-owner-v1'
const DAY=86400000
// const pattern=/^UTA-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-([aw][0-9a-f]{32})-[0-9a-f]{8}\.uta-backup$/
// 精简和兼容快照共用来源与回执。附件名称不匹配此规则。
const pattern=/^UTA4?-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-([aw][0-9a-f]{32})-[0-9a-f]{8}\.uta-backup$/
export const sourceId=name=>pattern.exec(name)?.[1]||''
export const strongTag=tag=>typeof tag==='string'&&/^"[\x21\x23-\x7e]{1,200}"$/.test(tag)
// 最早的云快照没有设备字段。只接受已发行的 UTC 时间与随机后缀，忽略自定义名和所有附件。
const legacy=/^UTA-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9]{8}\.uta-backup$/
export function externalSnapshot(name,owner){
  const source=sourceId(name)
  return source?source!==owner:legacy.test(name)
}
export const externalSource=name=>sourceId(name)?deviceLabel(name,''):'旧版 · 无设备标识'
// 选择绑定目录条目的全部版本信息。刷新后同名替换的文件不会继承勾选状态。
export const selectionKey=f=>JSON.stringify([f.name,f.modified,f.size,f.etag])
export function externalCandidates(files,owner){
  const names=new Set(),duplicated=new Set()
  for(const file of files){
    if(names.has(file.name))duplicated.add(file.name)
    names.add(file.name)
  }
  return files.filter(f=>externalSnapshot(f.name,owner)&&!duplicated.has(f.name)&&
    Number.isSafeInteger(f.size)&&f.size>0&&f.size<=500*1024*1024&&Number.isFinite(Date.parse(f.modified))&&
    (strongTag(f.etag)||bareDirectoryTag(f.etag)))
}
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
// 本次复核仅补齐已校验回执的版本，不改变其他备份、保留标记和上传游标。
export function saveRechecked(config,storage,before,updates){
  storage.setItem(key(config),JSON.stringify({...before,...updates}))
}
export function keepCount(config){
  const n=Number(config.keepRecent)
//   return Number.isInteger(n)&&n>=1&&n<=100?n:5
  // 新配置缺省保留十份，不覆盖原先明确保存的数量。
  return Number.isInteger(n)&&n>=1&&n<=100?n:10
}
const sum=files=>files.reduce((n,f)=>n+(Number.isSafeInteger(f.size)&&f.size>0?f.size:0),0)
// 对小快照使用 KB，确认清理前也能看到实际大小。
export const spaceText=bytes=>bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':bytes>0?Math.ceil(bytes/1024)+' KB':'0 KB'
// 按远程实际文件计数，每个附件只计一次。目录无法确认的字节单独提示。
export function cloudSpace(files){
  const sizes={legacy:0,compact:0,catalog:0,cover:0,avatar:0,audio:0,unknown:0,total:0}
  function add(group,size){
    if(!Number.isSafeInteger(size)||size<1){sizes.unknown++;return}
    sizes[group]+=size
    sizes.total+=size
  }
  for(const file of files)add(file.name.startsWith('UTA4-')?'compact':'legacy',file.size)
  for(const [name,entry] of files.assets||[]){
    const group=/^_uta-(audio|cover|avatar|catalog)-/.exec(name)?.[1]
    if(group)add(group,entry?.size)
  }
  return sizes
}
// 原匹配逻辑把目录格式差异和回执缺失都当作同一个错误。
// function matches(f,r){
//   return r?.verified===true&&r.size===f.size&&f.size>0&&strongTag(f.etag)&&r.etag===f.etag&&
//     /^[a-f0-9]{64}$/.test(r.sha256)&&Number.isFinite(Date.parse(f.modified))
// }
// 只允许目录省略外围引号。实际 GET 仍须返回原样带引号的强版本，绝不把裸值、弱版本或通配符用作条件。
const bareDirectoryTag=tag=>typeof tag==='string'&&/^[a-zA-Z0-9._:+-]{1,200}$/.test(tag)
// 真机排查只显示类型，不输出版本号、文件名、账号或云盘地址。
function versionKind(tag){
  if(!tag)return '缺失'
  if(strongTag(tag))return '强版本'
  if(/^W\//i.test(tag))return '弱版本'
  return bareDirectoryTag(tag)?'无引号':'格式异常'
}
export function sameVersion(directory,download){
  return strongTag(download)&&(directory===download||bareDirectoryTag(directory)&&directory===download.slice(1,-1))
}
// 区分本机回执、目录属性与实际回读，展示和日志只使用固定文案。
function directoryOrReceiptProblem(f,r){
  if(!r)return '本机没有这份备份的上传记录'
  if(r.verified!==true||r.quarantined||!/^[a-f0-9]{64}$/.test(r.sha256))return '本机上传记录未通过校验'
  if(!Number.isSafeInteger(f.size)||f.size<=0||r.size!==f.size)return '云端文件大小缺失或与上传记录不符'
  if(!Number.isFinite(Date.parse(f.modified)))return '目录修改时间无效'
  if(!f.etag)return '云盘目录未提供版本号'
  if(/^W\//i.test(f.etag))return '云盘目录仅提供弱版本号'
  if(!strongTag(f.etag)&&!bareDirectoryTag(f.etag))return '云盘目录版本号格式不受支持'
  return ''
}
// 先验证来源与目录，再单独检查下载版本。补验时不会合成或改写服务端的版本号。
// 兼容授权只对坚果云官方 HTTPS 端点有效。无引号的值不能伪造成强版本。
export function nutstore(config){
  try{return new URL(config.url).origin==='https://dav.jianguoyun.com'}catch{return false}
}
// export const compatible=config=>config.nutstorePrune===true&&nutstore(config)
// 仅官方坚果云缺省开启。显式关闭或配置类型异常时仍用严格模式。
export const compatible=config=>nutstore(config)&&(config.nutstorePrune===undefined||config.nutstorePrune===true)
export const bareMatch=(config,file,receipt)=>compatible(config)&&bareDirectoryTag(file.etag)&&file.etag===receipt?.etag
// 原 function fileProblem(f,r){
function fileProblem(f,r,config){
  const problem=directoryOrReceiptProblem(f,r)
  if(problem)return problem
  if(bareMatch(config,f,r))return ''
  if(!r.etag)return '上传回读未提供版本号'
  if(/^W\//i.test(r.etag))return '上传回读仅提供弱版本号'
  if(!strongTag(r.etag))return '上传回读版本号格式不受支持'
  return sameVersion(f.etag,r.etag)?'':'目录与回读版本号不一致'
}
// const matches=(f,r)=>!fileProblem(f,r)
const matches=(f,r,config)=>!fileProblem(f,r,config)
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
  // const safe=latest&&matches(latest,all[latest.name])&&new Set(files.map(f=>f.name)).size===files.length&&
  //   mine.every(f=>Number.isFinite(Date.parse(f.modified))&&Date.parse(f.modified)<=now+300000)
  // 清理和补验共用目录安全检查。没有本机文件时无需告警。
  const directoryProblem=new Set(files.map(f=>f.name)).size!==files.length?'目录有重复文件名':
    mine.some(f=>!Number.isFinite(Date.parse(f.modified))||Date.parse(f.modified)>now+300000)?'目录修改时间异常':''
//   const reason=latest?(directoryProblem||fileProblem(latest,all[latest.name])):''
  const reason=latest?(directoryProblem||fileProblem(latest,all[latest.name],config)):''
  const versionInfo=latest&&all[latest.name]?.verified===true?
    '最新本机备份 · 目录：'+versionKind(latest.etag)+' · 上传回读：'+versionKind(all[latest.name].etag):''
  const safe=!!latest&&!reason
  // 只复核已有摘要、大小完全相符的本机已验证回执。不能接管缺失回执或替换已有强版本。
  const recheck=directoryProblem?[]:mine.filter(f=>{
    const r=all[f.name]
//     return !directoryOrReceiptProblem(f,r)&&!strongTag(r.etag)
    return !directoryOrReceiptProblem(f,r)&&!strongTag(r.etag)&&!bareMatch(config,f,r)
  }).slice(0,5)
//   const verified=mine.filter(f=>matches(f,all[f.name]))
  const verified=mine.filter(f=>matches(f,all[f.name],config))
  // 切换格式后仍保护每种格式最新的一份已核验快照，旧设备可继续恢复。
  const formats=new Set()
  for(const [i,f] of verified.entries()){
    const time=Date.parse(f.modified),day=Math.floor(time/DAY),week=Math.floor((day+3)/7)
    // const keep=i<keepCount(config)||(now-time<7*DAY&&!days.has(day))||(now-time<30*DAY&&!weeks.has(week))
    const compact=f.name.startsWith('UTA4-')
//     const keep=!formats.has(compact)||i<keepCount(config)||(now-time<7*DAY&&!days.has(day))||(now-time<30*DAY&&!weeks.has(week))
    // 兼容模式按份数轮换；默认模式继续额外保护每日及每周代表。
    const layered=!compatible(config)&&((now-time<7*DAY&&!days.has(day))||(now-time<30*DAY&&!weeks.has(week)))
    const keep=!formats.has(compact)||i<keepCount(config)||layered
    formats.add(compact)
    days.add(day);weeks.add(week)
    if(all[f.name].pinned)pinned.add(f.name)
    else if(safe&&!keep)remove.push(f)
  }
  // 原 return {owner,devices:[...devices.values()],latest,safe:!!safe,quarantined,pinned,verified,remove,
  // 分开统计不可清理与按策略保留的快照。
  return {owner,devices:[...devices.values()],latest,safe,reason,recheck,unverified:mine.length-verified.length,quarantined,pinned,verified,remove,
    // 原 total:sum(files),bytes:sum(remove)}
    versionInfo,total:sum(files),bytes:sum(remove)}
}
// 每份删除后都复列目录。手动确认之后出现的候选项留到下次。
// 原 export async function pruneHistory({config,storage,list,verify,remove,active,expected,requiredLatest,now=Date.now()}){
// 保持数字返回值，另向调用者报告零删除的原因，避免把暂停显示成成功。
// export async function pruneHistory({config,storage,list,verify,remove,active,expected,requiredLatest,report=()=>{},now=Date.now()}){
export async function pruneHistory({config,storage,list,verify,remove,active,expected,requiredLatest,report=()=>{},progress=()=>{},confirmRemoval=false,now=Date.now()}){
  const plan=historyPlan(await list(),config,storage,now)
//   const targets=plan.remove.slice(0,10)
  // 手动操作锁定用户确认的完整名单。自动上传仍限制单轮请求，避免阻塞下一次同步。
  const manual=Array.isArray(expected)
  const targets=manual?plan.remove:plan.remove.slice(0,10)
  // 目录可能延迟更新。新提交尚未出现在首位时，绝不能用旧快照替代它来授权清理。
  // if(requiredLatest&&plan.latest?.name!==requiredLatest)return 0
  // if(!targets.length||!active())return 0
  if(requiredLatest&&plan.latest?.name!==requiredLatest){report('目录尚未确认最新上传');return 0}
  if(!targets.length||!active()){
    report(plan.reason||(targets.length?'同步状态已变化':plan.unverified?'有 '+plan.unverified+' 份本机备份未通过版本核对':''))
    return 0
  }
  if(expected&&JSON.stringify(targets)!==JSON.stringify(expected))throw Error('清理范围已变化，请刷新后再确认。')
  const latest=plan.latest,all=receipts(config,storage)
  await verify(latest,all[latest.name])
  const fresh=historyPlan(await list(),config,storage,now)
  // if(!fresh.safe||fresh.latest.name!==latest.name||fresh.latest.etag!==latest.etag)throw Error('最新备份有变化，已停止清理。')
  // 上传后的第二次目录读取必须确认最新文件和本批待清理项的顺序、版本、大小和时间都未变。
  if(!fresh.safe||fresh.latest.name!==latest.name||fresh.latest.etag!==latest.etag||
    fresh.latest.size!==latest.size||fresh.latest.modified!==latest.modified||
//     JSON.stringify(fresh.remove.slice(0,10))!==JSON.stringify(targets))throw Error('最新备份有变化，已停止清理。')
    JSON.stringify(manual?fresh.remove:fresh.remove.slice(0,10))!==JSON.stringify(targets))throw Error('最新备份有变化，已停止清理。')
//   let count=0
//   for(const f of targets){
//     const receipt=receipts(config,storage)[f.name]
//     if(!active()||!matches(f,receipt)||receipt.pinned||!fresh.remove.some(x=>x.name===f.name&&x.etag===f.etag))break
//     await remove(f,plan.owner,receipt)
//     remember(config,storage,f.name,null)
//     count++
//   }
  // 普通删除前后都要看到同一批文件。一次仅删一份，变动、撤权或目录延迟均停批。
  let count=0
  const unchanged=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
  for(const f of targets){
    const receipt=receipts(config,storage)[f.name]
    if(!active()||ownerId(storage)!==plan.owner||!matches(f,receipt,config)||receipt.pinned||
      !unchanged(receipt,all[f.name])||!unchanged(receipts(config,storage)[latest.name],all[latest.name])){
      report('设置或回执已变化，已停止清理')
      break
    }
    await remove(f,plan.owner,receipt)
    if(confirmRemoval||compatible(config)){
      const files=await list()
      const after=historyPlan(files,config,storage,now)
      if(files.some(entry=>entry.name===f.name)||!after.safe||!unchanged(after.latest,latest))
        throw Error('目录未确认删除结果，已停止清理。')
      // 目录已确认消失才计数；其余候选的版本、时间和顺序仍须匹配预览。
      remember(config,storage,f.name,null)
      progress(++count,files)
      const pending=targets.slice(count)
//       if(!unchanged(after.remove.slice(0,pending.length),pending))
      if(!unchanged(manual?after.remove:after.remove.slice(0,pending.length),pending))
        throw Error('其余清理范围已变化，已停止清理。')
    }else{
      // 兼容旧版合成传输适配器，仅使用其已确认的条件删除结果。
      remember(config,storage,f.name,null)
      progress(++count)
    }
  }
  return count
}
