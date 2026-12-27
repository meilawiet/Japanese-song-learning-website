// Windows S1. Only opaque revisions, file metadata and result codes persist.
import { identifySongs, localAudioHashes } from './desktopCloudIdentity.js'

export const REVISION = 'uta-win-sync-revision'
const slot = c => 'uta-win-sync:' + JSON.stringify([c.url.replace(/\/+$/, ''), c.username])
export function nextSyncDelay(c,last,now,dirtyAt) {
  if (!c.auto || c.mode === 'manual') return null
  const seconds = c.syncSeconds ?? 86400
  if (c.mode !== 'realtime') return seconds ? Math.max(0,last + seconds*1000-now) : null
  return Math.max(0,Math.min(last+600000,dirtyAt == null ? Infinity : dirtyAt+15000)-now)
}
export function readSyncState(c,s=localStorage) {
  try {
    const v=JSON.parse(s.getItem(slot(c)))
    if ((!v?.own || (Array.isArray(v.own) && v.own.every(x=>typeof x==='string')))
      && (!v?.outbox || (Number.isFinite(v.outbox.at) && typeof v.outbox.revision==='string'))
      && Array.isArray(v?.seen) && v.seen.every(k=>typeof k==='string') && Array.isArray(v.log) && v.log.every(x=>Number.isFinite(x?.at) && typeof x.result==='string')
      && (!v.pending || typeof v.pending.key==='string') && Number.isFinite(v.last)) return v
  } catch { /* recheck malformed checkpoints */ }
  return {seen:[],log:[],last:0}
}
function save(c,s,v,result) {
  if(result) {
    v.last=Date.now()
    v.log=[{at:v.last,result},...v.log].slice(0,20)
  }
  s.setItem(slot(c),JSON.stringify(v))
}
export function markDirty(c,s=localStorage) {
  const revision=crypto.randomUUID()
  s.setItem(REVISION,revision)
  const v=readSyncState(c,s)
  v.outbox={revision,at:Date.now()}
  save(c,s,v)
}
export function acceptSnapshot(c,key,s=localStorage) {
  const v=readSyncState(c,s)
  if (!key || v.pending?.key!==key) return false
  v.seen.push(key)
  if(v.outbox) delete v.outbox.deferred
  delete v.pending
  save(c,s,v,'已核对')
  return true
}
const id=f=>JSON.stringify([f.name,f.modified||'',Math.max(0,f.size||0)])
const time=f=>Date.parse(f.modified)||0
const normalize=x=>String(x??'').normalize('NFKC').trim().toLowerCase()
const identity=x=>JSON.stringify([normalize(x.title),normalize(x.artist)])
export function diffSongs(local,remote,hashes) {
  // Validated v3 and expanded v4 songs use the same identity rules as import previews.
  if(remote.every(song=>Array.isArray(song.lines))){
    const {added,conflicts}=identifySongs(local,remote,hashes)
    return {added,similar:conflicts.map(song=>song.id)}
  }
  // Legacy summary-only inputs lack lyrics and audio evidence. Flag possible matches for review.
  const ids=new Set(local.map(x=>x.id)), names=new Set(local.map(identity))
  const added=remote.filter(x=>!ids.has(x.id))
  return {added,similar:added.filter(x=>names.has(identity(x))).map(x=>x.id)}
}
async function hash(bytes) {
  const raw=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(raw),x=>x.toString(16).padStart(2,'0')).join('')
}
export async function digest(data) {
  const blobs=[]
  const json=JSON.stringify(data,(_,x)=>{
    if (!(x instanceof Blob)) return x
    blobs.push(x)
    return [x.type,x.size]
  })
  const hashes=[]
  for(const b of blobs) hashes.push(await hash(await b.arrayBuffer()))
  return hash(new TextEncoder().encode(json+hashes.join('')))
}
export async function synchronize(o) {
  const {config:c,storage:s=localStorage}=o
  const v=readSyncState(c,s)
  const revision=s.getItem(REVISION)
  const list=async()=> (await o.list()).filter(f=>/^UTA4?-[A-Za-z0-9_.-]+\.uta-backup$/.test(f.name))
    .sort((a,b)=>time(b)-time(a)||b.name.localeCompare(a.name))
  function finish(result,extra={}) {
    const current=readSyncState(c,s)
    v.outbox=current.outbox
    if (s.getItem(REVISION)===revision) {
      if(extra.confirmed) delete v.outbox
      else if(v.outbox && !o.reviewOnly) v.outbox.deferred=true
    }
    save(c,s,v,result)
    return {result,pending:v.pending,...extra}
  }
  try {
    const files=await list()
    const keys=files.map(id)
    const seen=new Set(v.seen)
    for(const f of files) if(v.own?.includes(f.name)) {
      seen.add(id(f))
      v.own=v.own.filter(name=>name!==f.name)
    }
    if(!v.initialized) {
      keys.filter(k=>!seen.has(k)).slice(1).forEach(k=>seen.add(k))
      v.initialized=true
    }
    v.seen=[...seen]
    const data=await o.create()
    for(const f of files) {
      const key=id(f)
      if(seen.has(key)) continue
      if(o.automatic && v.pending?.identityChecked===true && key===v.pending.key && revision===v.pending.revision) return finish('云端待核对')
      const inspection=await o.inspect(await o.download(f.name))
      if(!inspection.cloudCatalog) throw Error('不是跨端快照')
      const remote=inspection.manifest.songs
      const hashes=await localAudioHashes(data.songs,remote,o.digestAudio)
      const diff=o.compare ? await o.compare(data.songs,remote,hashes) : diffSongs(data.songs,remote,hashes)
      if(diff.added.length || diff.similar.length) {
        v.pending={key,revision,identityChecked:true,count:diff.added.length,similar:diff.similar.length}
        return finish('云端待核对',{diff,inspection})
      }
      v.seen.push(key)
    }
    delete v.pending
    if(o.reviewOnly) return finish('暂无新歌')
    if(!data.songs.length) return finish('空库未上传')
    const sum=await digest(data)
    const previous=files.find(f=>f.name===v.uploaded)
    if(sum===v.digest && previous && previous.name.startsWith(c.compact===true?'UTA4-':'UTA-')) {
      v.revision=revision
      return finish('内容无变化',{confirmed:true})
    }
    if(JSON.stringify(keys)!==JSON.stringify((await list()).map(id))) return finish('目录变化，稍后检查')
    const name=await o.upload(data,{revision,fingerprint:sum})
    if(!name) throw Error('上传未确认')
    v.own=[...(v.own||[]),name]
    v.uploaded=name
    v.revision=revision
    v.digest=sum
    return finish('已上传',{confirmed:true,uploaded:name})
  } catch(error) {
    save(c,s,readSyncState(c,s),'同步失败')
    throw error
  }
}
export function saveReceiptCursor(c,name,r,s=localStorage) {
  const v=readSyncState(c,s)
  v.own=[...new Set([...(v.own||[]),name])]
  if(!r.partial && !r.includeKey){
    v.uploaded=name
    v.revision=r.revision
    v.digest=r.fingerprint
    if(s.getItem(REVISION)===r.revision)delete v.outbox
    if(!r.manual)v.initialized=true
  }
  save(c,s,v,r.manual?'单独上传已校验':'上传已回读校验')
}
export function setRetry(c,failed,s=localStorage) {
  const v=readSyncState(c,s)
  const previous=[30000,60000,120000,240000,480000,900000].includes(v.retry)?v.retry:15000
  v.retry=failed ? Math.min(previous*2,900000) : 0
  v.retryAt=failed ? Date.now()+v.retry : 0
  save(c,s,v,failed && v.log[0]?.result!=='同步失败'?'同步失败':null)
  return v.retryAt
}
export function historyLog(c,message,s=localStorage){
  save(c,s,readSyncState(c,s),message)
}
export function recordUpload(c,name,s=localStorage) {
  const v=readSyncState(c,s)
  v.own=[...new Set([...(v.own||[]),name])]
  save(c,s,v,'单独上传成功')
}
