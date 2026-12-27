// 同步只在同一 WebDAV 账号和目录内比较；从不把密码、歌词或对话写进日志。
// 与导入预览共用同曲证据，扫描仅判断是否需要核对，不修改歌曲和学习资料。
import {identifySongs,localAudioHashes} from './cloudIdentity.js'
export const SYNC_EVENT = 'uta:sync-status'
export const DIRTY_EVENT = 'uta:cloud-dirty'
export const REVISION = 'uta-cloud-revision-v1'
const STATE_KEY = 'uta-sync-checkpoint-v1'
const EMPTY = () => ({seen:[],log:[],lastCheck:0})
const account = config => JSON.stringify([config.url?.replace(/\/+$/,''),config.username])
export function syncMode(config){
  return !config.auto ? 'manual' : config.mode==='realtime' ? 'realtime' : 'scheduled'
}
export function readSyncState(config,storage=localStorage){
  try{
    const s=JSON.parse(storage.getItem(STATE_KEY))
    if(s?.account===account(config)&&Array.isArray(s.seen)&&Array.isArray(s.log))return s
  }catch{/* 本地游标损坏时重新预览，绝不假设已处理。 */}
  return EMPTY()
}
function save(config,state,storage){
  storage.setItem(STATE_KEY,JSON.stringify({...state,account:account(config)}))
  if(typeof window!=='undefined')window.dispatchEvent(new Event(SYNC_EVENT))
}
export function recordSync(config,patch,message,storage=localStorage){
  const state=readSyncState(config,storage)
  const log=[{time:Date.now(),message},...state.log].slice(0,20)
  save(config,{...state,...patch,log},storage)
  return message
}

// 本机待上传与云端待核对分别保存。只留最近一次编辑的版本和时间，不复制学习资料。
export function queueCloudEdit(config,storage=localStorage,now=Date.now()){
  const revision=crypto.randomUUID()
  storage.setItem(REVISION,revision)
  if(config.url&&config.username){
    const state=readSyncState(config,storage)
    save(config,{...state,outbox:{revision,at:now}},storage)
  }
  if(typeof window!=='undefined')window.dispatchEvent(new Event(DIRTY_EVENT))
}

// 正在同步只表示当前进程正在执行任务，重启后不能残留旋转图标。
let runningAccount=null
export function setSyncRunning(config,running){
  runningAccount=running?account(config):null
  if(typeof window!=='undefined')window.dispatchEvent(new Event(SYNC_EVENT))
}
export function syncRunning(config){
  return runningAccount===account(config)
}
export function syncIndicator(config,state,running=syncRunning(config)){
  if(!config.url||!config.username)return 'idle'
  if(running)return 'syncing'
  if(state.retry||state.outcome==='failed')return 'failed'
  if(state.pending)return 'review'
  if(state.outbox)return 'waiting'
  return state.outcome==='success'?'synced':'idle'
}

// 新编辑的截止时间跨进程保留。只在实时模式下提前触发，冲突、空歌库沿用常规轮询。
export function queuedSyncDelay(config,state,last,now,startup=false){
  const edit=state.outbox
  const active=syncMode(config)==='realtime'&&edit&&!edit.deferred&&!state.pending
  if(active&&edit.immediate)return 0
  const at=active?Math.min(now,edit.at):0
  return nextSyncDelay(config,last,now,at,startup)
}

export const fileKey=file=>JSON.stringify([file.name,file.modified||'',file.size])
export function newestFirst(files){
  return [...files].sort((a,b)=>(Date.parse(b.modified)||0)-(Date.parse(a.modified)||0)||b.name.localeCompare(a.name))
}
// 初次对接只检查最新一份，历史文件仍可逐份手动恢复。以后并发快照逐份确认。
export function unseenFiles(files,state){
  const known=new Set(state.seen)
  const ordered=newestFirst(files)
  if(!state.initialized)return ordered.slice(0,1)
  return ordered.filter(f=>!known.has(fileKey(f))&&(f.name!==state.uploaded||!!state.uploadedKey))
}
export function acceptSnapshot(config,key,storage=localStorage){
  const state=readSyncState(config,storage)
  if(!key||key!==state.pending?.key)return false
  recordSync(config,{seen:[...new Set([...state.seen,key])],pending:null},'已处理云端快照',storage)
  return true
}

// JSON 字段按名称排序，忽略对象插入顺序。大音频分块摘要，避免一次分配整首歌的内存。
async function hash(value){
  const bytes=typeof value==='string'?new TextEncoder().encode(value):value
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
}
async function blobId(blob){
  if(!blob)return null
  const parts=[]
  for(let at=0;at<blob.size;at+=4194304)parts.push(await hash(await blob.slice(at,at+4194304).arrayBuffer()))
  return [blob.size,blob.type,parts]
}
export async function syncFingerprint(backup){
  const songs=[]
  for(const {audioBlob,...song} of backup.songs)songs.push({...song,audioBlob:await blobId(audioBlob)})
  const data={songs,state:backup.state,extras:backup.extras,avatar:await blobId(backup.avatar)}
  return hash(JSON.stringify(data,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)
    ?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x))
}

// // 首阶段只展示差异。相同编号永远保留本机；标题和歌手相同的异号曲目提示复核。
// export function describeChanges(local,remote){
//   const ids=new Set(local.map(song=>song.id))
//   const key=s=>JSON.stringify([s.title,s.artist].map(t=>String(t||'').normalize('NFKC').trim().toLowerCase()))
//   const names=new Set(local.map(key))
//   const added=[],similar=[]
//   for(const song of remote){
//     if(ids.has(song.id))continue
//     if(names.has(key(song)))similar.push(song.id)
//     names.add(key(song))
//     added.push(song)
//   }
//   return {added,similar}
// }
// 只有唯一匹配才略过。冲突仍属于待核对清单，保持原有顺序和计数约定。
export function describeChanges(local,remote,hashes){
  const {added,conflicts}=identifySongs(local,remote,hashes)
  const similar=conflicts.map(song=>song.id)
  const review=new Set([...added.map(song=>song.id),...similar])
  return {added:remote.filter(song=>review.has(song.id)),similar}
}

// export async function synchronize({config,storage=localStorage,list,download,inspect,create,upload,active=()=>true,automatic=false,forceUpload=false}){
// 已有待核对时只读检查，远端撤回也不转为上传。
// export async function synchronize({config,storage=localStorage,list,download,inspect,create,upload,active=()=>true,automatic=false,forceUpload=false,reviewOnly=false}){
// export async function synchronize({config,storage=localStorage,list,download,inspect,create,upload,active=()=>true,automatic=false,forceUpload=false,reviewOnly=false,recheck=false}){
// 原生端仅对存在同尺寸云音频的本地候选计算摘要。
export async function synchronize({config,storage=localStorage,list,download,inspect,create,upload,active=()=>true,automatic=false,forceUpload=false,reviewOnly=false,recheck=false,digestAudio}){
  const state=readSyncState(config,storage)
  const revision=storage.getItem(REVISION)
  const files=await list()
  if(!active())return null
  const incoming=unseenFiles(files,state)
  const pendingKeys=new Set(incoming.map(fileKey))
  const seen=files.map(fileKey).filter(k=>!pendingKeys.has(k))
  // 记下首次看到的本机快照属性，后续同名文件被其他设备改写也要重新核对。
  const own=files.find(f=>f.name===state.uploaded)
  // 成功检查后取消上次失败的重试提示。
  // 仅记录本机结果，旧版无结果时不将连接成功误报为同步成功。
  const patch={outcome:"checked",retry:null,initialized:true,seen,lastCheck:Date.now(),uploadedKey:state.uploadedKey||(own&&fileKey(own))}
//   const finish=(changes,message)=>({message:recordSync(config,{...patch,...changes},message,storage),files})
  // 结束时重新读队列，禁止旧任务清掉传输期间的新编辑。仅在成功或确认内容相同时结清。
  const finish=(changes,message,confirmed=false)=>{
    const {outbox}=readSyncState(config,storage)
    const newer=storage.getItem(REVISION)!==revision
    const result={...patch,...changes}
    if(confirmed&&!newer)result.outbox=null
    else if(outbox){
      if(newer)result.outbox={...outbox,immediate:true}
      else if(!result.pending)result.outbox={...outbox,deferred:true}
    }
    if(confirmed&&newer)result.outcome='checked'
    return {message:recordSync(config,result,message,storage),files}
  }
//   if(incoming.length&&!forceUpload){
//     const file=incoming[0],key=fileKey(file)
//     if(automatic&&state.pending?.key===key&&state.pending.revision===revision&&state.pending.remaining===incoming.length){
  // 同一轮按新到旧扫描。仅有进度变化的快照不需要人工处理，也不能挡住更早的新歌。
  for(const [index,file] of incoming.entries()){
    if(forceUpload)break
    const key=fileKey(file),remaining=incoming.length-index
    // 升级前留下的零首待核对项也要重新检查一次。
    // if(automatic&&state.pending?.key===key&&state.pending.count>0&&state.pending.revision===revision&&state.pending.remaining===remaining){
    // 旧检查点可能把已匹配歌曲留在待核对中，升级后重检一次。
    if(automatic&&state.pending?.key===key&&state.pending.identityChecked&&state.pending.count>0&&state.pending.revision===revision&&state.pending.remaining===remaining){
//       save(config,{...state,...patch},storage)
      // 列目录期间也可能发生本机编辑。
      save(config,{...readSyncState(config,storage),...patch},storage)
      return null
    }
    const blob=await download(file.name)
    if(!active())return null
    const preview=await inspect(blob)
    if(!preview.cloudCatalog)throw Error('该备份不支持跨端同步，请手动预览。')
    const backup=await create()
    if(!active())return null
    // const diff=describeChanges(backup.songs,preview.manifest.songs)
    // 摘要计算中可能切换账号或中止操作，不能确认旧目录。
    const hashes=await localAudioHashes(backup.songs,preview.manifest.songs,digestAudio)
    if(!active())return null
    const diff=describeChanges(backup.songs,preview.manifest.songs,hashes)
//     const pending={key,modified:file.modified,revision,count:diff.added.length,similar:diff.similar.length,remaining:incoming.length}
//     const message=!pending.count?'发现新快照，没有新编号歌曲。请核对或跳过，学习进度未合并。':'发现 '+pending.count+' 首待核对歌曲'+(pending.similar?'，其中 '+pending.similar+' 首疑似重复':'')+'。请在云同步确认，尚未改动本机。'
    // 已有编号的内容一律保留本机版。仅在下载和解析成功后推进游标，不清空待上传队列。
    if(!diff.added.length){
      seen.push(key)
      continue
    }
    // const pending={key,modified:file.modified,revision,count:diff.added.length,similar:diff.similar.length,remaining}
    // 仅本机保存已使用身份规则的标记。
    const pending={key,modified:file.modified,revision,count:diff.added.length,similar:diff.similar.length,remaining,identityChecked:true}
    const message='发现 '+pending.count+' 首待核对歌曲'+(pending.similar?'，其中 '+pending.similar+' 首疑似重复':'')+'。请在云同步确认，尚未改动本机。'
    return {...finish({pending},message),preview,diff,pending}
  }
  // 即使本地发生过初始化写入，也先对比实际内容。不得用上传结束时的新修订号覆盖待同步编辑。
  if(reviewOnly)return finish({pending:null},'已重新检查，暂无待核对的备份。')
//   if(!forceUpload&&revision&&state.revision===revision&&state.includeKey===!!config.includeKey&&files.some(f=>f.name===state.uploaded))
  // if(!forceUpload&&!recheck&&!state.outbox&&revision&&state.revision===revision&&state.includeKey===!!config.includeKey&&files.some(f=>f.name===state.uploaded))
  // 切换压缩或兼容格式即使内容未变也需要提交一次，后续恢复正常去重。
  const sameFormat=(config.compact===true)===!!state.uploaded?.startsWith('UTA4-')
  if(sameFormat&&!forceUpload&&!recheck&&!state.outbox&&revision&&state.revision===revision&&state.includeKey===!!config.includeKey&&files.some(f=>f.name===state.uploaded))
//     return finish({outcome:'success',pending:null},'已检查，数据没有变化')
    return finish({outcome:'success',pending:null},'已检查，数据没有变化',true)
  const backup=await create()
  // 空歌库的新设备先从历史快照挑选，不自动把空库排到云端最前。
  if(!active())return null
  if(automatic&&!forceUpload&&!backup.songs.length&&!state.uploaded)
    return finish({pending:null},'本机暂无歌曲，可从云端备份中导入')
  const fingerprint=await syncFingerprint(backup)
  if(!active())return null
  // if(!forceUpload&&state.fingerprint===fingerprint&&files.some(f=>f.name===state.uploaded))
  if(sameFormat&&!forceUpload&&state.fingerprint===fingerprint&&files.some(f=>f.name===state.uploaded))
//     return finish({outcome:'success',pending:null,revision,includeKey:!!config.includeKey},'已检查，数据没有变化')
    return finish({outcome:'success',pending:null,revision,includeKey:!!config.includeKey},'已检查，数据没有变化',true)
  // 在准备资料期间又有其他设备提交时，留到下轮预览，不抢先上传。
  if(!forceUpload){
    const current=await list()
    if(!active())return null
    if(current.length!==files.length||current.some(f=>!seen.includes(fileKey(f))))
      return finish({},'云端目录有变化，请重新同步')
  }
  // 原 const uploaded=await upload(backup)，将本次指纹和起始修订号一起记入待校验回执。
  const uploaded=await upload(backup,{fingerprint,revision})
  if(!active())return null
  const changed=storage.getItem(REVISION)!==revision
  const message=changed?'备份已上传，期间的新修改仍待同步':'本机备份已上传'
//   return {...finish({outcome:changed?'checked':'success',uploaded,uploadedKey:null,revision,fingerprint,includeKey:!!config.includeKey,pending:incoming.length?state.pending:null},message),uploaded}
//   return {...finish({outcome:changed?'checked':'success',uploaded,uploadedKey:null,revision,fingerprint,includeKey:!!config.includeKey,pending:incoming.length?state.pending:null},message,true),uploaded}
  // 只有强制单独上传未扫描新快照时才保留原有待核对；常规同步走到这里说明全部新快照已确认无新歌并略过。
  return {...finish({outcome:changed?'checked':'success',uploaded,uploadedKey:null,revision,fingerprint,includeKey:!!config.includeKey,pending:forceUpload&&incoming.length?state.pending:null},message,true),uploaded}
}

// 失败时间跨启动保存。调度必须绕过原定时间隔，否则定时模式可能要等到次日。
export function retryDelay(failures){
  return Math.min(900000,30000*2**Math.min(Math.max(0,failures),5))
}
export function retryWait(delay,retryAt,now,paused){
  return Math.max(0,retryAt?Math.min(900000,retryAt-now):delay,paused?15000:0)
}

// 手动模式不自动联网。实时变更防抖 15 秒，前台空闲每 10 分钟检查其他设备。
export function nextSyncDelay(config,last,now,dirtyAt=0,startup=false){
  const mode=syncMode(config)
  if(mode==='manual')return null
  const interval=mode==='realtime'?600000:Number(config.syncSeconds)*1000
  if(!Number.isFinite(interval)||interval<=0)return null
  // 启动检查只在有效自动模式下生效，手动和零间隔始终优先。
  if(startup)return 0
  const due=last>0&&last<=now?last+interval:now
//   const next=mode==='realtime'&&dirtyAt?Math.min(due,dirtyAt+30000):due
//   const next=mode==='realtime'&&dirtyAt?Math.min(due,dirtyAt+5000):due
  // 连续编辑合并到最后一次变更后 15 秒，空闲轮询仍为 10 分钟。
  const next=mode==='realtime'&&dirtyAt?Math.min(due,dirtyAt+15000):due
  return Math.max(0,next-now)
}
