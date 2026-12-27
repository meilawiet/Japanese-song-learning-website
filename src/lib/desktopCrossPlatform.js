import { expandCompact, packCompact } from './cloudCompact.js'
import { selectableSources, listingKey, nutstoreMode, historyBytes, ownerId, sourceId, snapshotName, strongTag, receipts, remember, pruneHistory } from './desktopHistory.js'
import { readSyncState, REVISION, digest, saveReceiptCursor, historyLog } from './desktopSync.js'
import { MERGE_KEYS, MERGE_KEY, collectionWrites, localCollections } from './desktopMerge.js'
import { createLearningBackup, songsFromLearningBackup, BACKUP_STORAGE_KEYS } from './learningBackup.js'
import { createCloudBackup, inspectCloudBackup } from './cloudBackup.js'
import { cloudAudioSong, songsFromCloudCatalog, reuseCloudAudio, sharedProgress, preserveDesktopPreferences, validateCloudAudio, MAX_CLOUD_FILE, CLOUD_SNAPSHOT_NAME } from './cloudAudioCatalog.js'
import { collectCloudExtras } from './cloudData.js'
import { loadLocalSongs, loadLocalSong, replaceLocalSongs, attachDownloadedCloudAudio } from './localSongStore.js'
import { saveLocalProfile } from './localProfile.js'
import { replaceLyricChats } from './lyricChatStore.js'
import { saveAiSettings } from './aiSettings.js'
import { saveRestoreSnapshot } from './restoreSnapshot.js'

const bridge = () => window.utaDesktop
let transferInProgress = false
export function tryStartDesktopWebDavOperation() {
  if (transferInProgress) return null
  transferInProgress = true
  return () => { transferInProgress = false }
}
export function normalizedWebDav(value) {
  let url
  try { url = new URL(value?.url) } catch { throw new Error('请填写有效的 WebDAV HTTPS 目录。') }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search || !value.username?.trim() || !value.password) throw new Error('请填写 HTTPS 目录、账号和应用密码。')
  return { url: url.href.replace(/\/+$/, '') + '/', username: value.username, password: value.password }
}

export function webDavEntries(xml, base, singleName = null, includeAssets = false) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror') || doc.doctype || doc.documentElement.namespaceURI !== 'DAV:' || doc.documentElement.localName !== 'multistatus') throw new Error('WebDAV 目录格式无效。')
  const root = new URL(base), result = []
  for (const item of doc.getElementsByTagNameNS('DAV:', 'response')) {
    const href = item.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent
    let url, name
    try { url = new URL(href, root); name = decodeURIComponent(url.pathname.slice(root.pathname.length)) } catch { continue }
    if (url.origin !== root.origin || url.username || url.password || url.search || url.hash || !url.pathname.startsWith(root.pathname) || name.includes('/')) continue
    if (singleName ? name !== singleName : !CLOUD_SNAPSHOT_NAME.test(name) && !(includeAssets && /^_uta-(catalog|cover|avatar|audio)-[a-f0-9]{64}\.bin$/.test(name))) continue
    const directStatus = [...item.children].find(child => child.localName === 'status')?.textContent || ''
    if (directStatus && !/HTTP\/\S+ 2\d\d\b/.test(directStatus)) continue
    const properties = [...item.getElementsByTagNameNS('DAV:', 'propstat')].filter(prop => /HTTP\/\S+ 200\b/.test(prop.getElementsByTagNameNS('DAV:', 'status')[0]?.textContent || ''))
    if(properties.some(prop=>prop.getElementsByTagNameNS('DAV:','collection').length))continue
    const field=key=>{
      const values=new Set(properties.flatMap(prop=>[...prop.getElementsByTagNameNS('DAV:',key)].map(n=>n.textContent.trim())))
      if(values.size>1)throw Error('WebDAV 目录属性冲突，请刷新后重试。')
      return [...values][0]||''
    }
    const raw=field('getcontentlength')
    const size=/^\d+$/.test(raw)&&Number.isSafeInteger(Number(raw))?Number(raw):-1
    result.push({name,size,etag:field('getetag'),modified:field('getlastmodified')})
  }
  return result.sort((a,b)=>(Date.parse(b.modified)||0)-(Date.parse(a.modified)||0)||b.name.localeCompare(a.name))
}

async function stage(blob, signal, report) {
  if (!(blob instanceof Blob) || !blob.size || blob.size > MAX_CLOUD_FILE) throw new Error('单个云文件须在 500 MiB 以内。')
  const { id } = await bridge().webDav('begin')
  try {
    for (let offset = 0; offset < blob.size; offset += 256 * 1024) {
      signal?.throwIfAborted()
      await bridge().webDav('append', { id, bytes: await blob.slice(offset, offset + 256 * 1024).arrayBuffer() })
      report?.({ phase: '准备文件', done: Math.min(offset + 256 * 1024, blob.size), total: blob.size })
    }
    return id
  } catch (error) { await bridge().webDav('release', { id }); throw error }
}

export async function digestAudio(blob, signal) {
  const id = await stage(blob, signal)
  try { signal?.throwIfAborted(); return (await bridge().webDav('digest', { id })).sha256 }
  finally { await bridge().webDav('release', { id }) }
}
async function remoteAudio(config, ref, signal) {
  signal?.throwIfAborted()
  const result = await bridge().webDav('stat', { config, name: ref.name })
  signal?.throwIfAborted()
  if (!result.exists) return false
  const entry = webDavEntries(result.xml, config.url, ref.name)[0]
  if (!entry) return false
  if (entry.size !== -1 && entry.size !== ref.size) throw new Error('云端已有音频大小异常，未提交新快照。')
  return true
}

export async function listCrossPlatformSnapshots(settings, signal, create = true) {
  const config = normalizedWebDav(settings)
  signal?.throwIfAborted()
  const { xml } = await bridge().webDav('directory', { config, create })
  signal?.throwIfAborted()
  const entries=webDavEntries(xml,config.url,null,true)
  const snapshots=entries.filter(f=>CLOUD_SNAPSHOT_NAME.test(f.name))
  if(snapshots.some(f=>f.name.startsWith('UTA4-')&&!sourceId(f.name)))throw Error('精简快照文件名异常，请检查云端目录。')
  if(new Set(snapshots.map(f=>f.name)).size!==snapshots.length)throw Error('云端快照名称重复，已暂停操作。')
  return Object.assign(snapshots,{usage:historyBytes(entries)})
}

async function readStaged({id,size,sha256,etag},signal,report=()=>{}) {
  try {
    const parts=[]
    for(let offset=0;offset<size;offset+=256*1024){
      signal?.throwIfAborted()
      const chunk=await bridge().webDav('read',{id,offset})
      if(chunk.byteLength!==Math.min(256*1024,size-offset))throw Error('下载分块不完整，未保存。')
      parts.push(chunk)
      report({phase:'读取已校验文件',done:offset+chunk.byteLength,total:size})
    }
    const file=new Blob(parts,{type:'application/octet-stream'})
    return Object.assign(file,{sha256,etag})
  } finally {await bridge().webDav('release',{id})}
}
async function expandIfNeeded(config,name,file,signal,report){
  if(!name.startsWith('UTA4-'))return file
  let blob
  try{
    blob=await expandCompact(file,(asset,expected)=>downloadCloudFile(config,asset,{signal,report,expected}))
  }catch(error){
    signal?.throwIfAborted()
    throw Error('无法读取 v4 精简快照，请检查目录和附件是否完整。'+error.message)
  }
  return Object.assign(blob,{webDavOrigin:config.url,sha256:file.sha256,etag:file.etag})
}
async function verifySnapshot(config,name,receipt,{signal,allowMissing,ifMatch}={}){
  signal?.throwIfAborted()
  const transfer=await bridge().webDav('download',{config,name,allowMissing,ifMatch})
  if(transfer.missing)return null
  if(transfer.size!==receipt.size||transfer.sha256!==receipt.sha256){
    await bridge().webDav('release',transfer)
    throw Object.assign(Error('快照回读校验不符，已保留云端文件。'),{mismatch:true})
  }
  const file=await expandIfNeeded(config,name,await readStaged(transfer,signal),signal)
  if(!(await inspectCloudBackup(file)).cloudCatalog)throw Error('快照回读格式错误。')
  if(receipt.verified&&file.etag!==receipt.etag)throw Error('快照版本已变化。')
  return file.etag||''
}
function confirmReceipt(config,name,r,etag){
  saveReceiptCursor(config,name,r)
  remember(config,localStorage,name,{verified:true,size:r.size,sha256:r.sha256,etag,pinned:false})
}
export async function resumeReceipts(settings,signal){
  const config=normalizedWebDav(settings), owner=ownerId(localStorage)
  const confirmed=[]
  if(!owner)return confirmed
  for(const [name,r] of Object.entries(receipts(config,localStorage))){
    if(sourceId(name)!==owner||r?.verified!==false)continue
    try{
      const etag=await verifySnapshot(config,name,r,{signal,allowMissing:true})
      if(etag===null){remember(config,localStorage,name,null);continue}
      confirmReceipt(config,name,r,etag)
      confirmed.push({name,...r})
    }catch(error){
      if(!error.mismatch)throw error
      remember(config,localStorage,name,{quarantined:true})
      historyLog(config,'快照校验不符，原文件已隔离')
    }
  }
  return confirmed
}
export async function cleanDesktopHistory(settings,{signal,expected,requiredLatest,active=()=>true}={}){
  const config=normalizedWebDav(settings)
  return pruneHistory({config:settings,storage:localStorage,confirmRemoval:true,
    list:()=>listCrossPlatformSnapshots(config,signal,false),
    active:()=>active()&&!signal?.aborted&&!readSyncState(config).pending,expected,requiredLatest,
    verify:(file,receipt)=>verifySnapshot(config,file.name,receipt,{signal,ifMatch:strongTag(receipt.etag)?receipt.etag:undefined}),
    remove:async(file,owner,receipt)=>{
      const saved=await bridge().webDav('load')
      if(saved.url!==config.url||saved.username!==config.username||saved.keepRecent!==settings.keepRecent||
        nutstoreMode(saved)!==nutstoreMode(settings)||(!expected&&!saved.autoPrune)||!active()||readSyncState(config).pending)
        throw Error('配置已变化或云端待核对。')
      signal?.throwIfAborted()
      await bridge().webDav('pruneSnapshot',{config:saved,name:file.name,receipt})
    }
  })
}

export function otherSources(files,config){
  const pending=readSyncState(config).pending
  try{return selectableSources(files,config,localStorage,pending&&JSON.parse(pending.key)[0])}
  catch{return new Map()}
}

export async function deleteSelectedSnapshots(config,files,source,selected,signal){
  const list=()=>listCrossPlatformSnapshots(config,signal,false)
  let remaining=files, count=0
  try{
    const targets=remaining.filter(f=>selected.includes(f.name))
    if(!targets.length||targets.length!==selected.length)throw Error('请选择单个来源的快照。')
    for(const target of targets){
      const current=await list()
      const allowed=otherSources(current,config).get(source)
      if(listingKey(current)!==listingKey(remaining)||!allowed?.some(f=>f.name===target.name))
        throw Error('云端目录或待核对状态已变化。')
      const {name,etag,size}=target
      const transfer=await bridge().webDav('download',{config,name,ifMatch:strongTag(etag)?etag:undefined})
      const file=await readStaged(transfer,signal)
      if(file.etag!==etag||file.size!==size)throw Error('文件版本或大小已变化。')
      const expanded=await expandIfNeeded(config,name,file,signal)
      if(!(await inspectCloudBackup(expanded)).cloudCatalog)throw Error('无法确认跨端快照。')
      if(!otherSources(current,config).get(source)?.some(f=>f.name===name))throw Error('目标已失效。')
      signal.throwIfAborted()
      await bridge().webDav('deleteSelectedSnapshot',{config,name,source,confirmedName:name,
        receipt:{size,etag,sha256:file.sha256}})
      remaining=remaining.filter(f=>f.name!==name)
      if(listingKey(await list())!==listingKey(remaining))throw Error('删除结果未确认或目录已变化。')
      count++
    }
    return count
  }catch(error){throw Error('已确认删除 '+count+' 份，操作停止。'+error.message)}
}

export async function uploadCrossPlatformSnapshot(settings,data,{signal,report=()=>{},checkpoint,active=()=>true}={}) {
  const compact=settings.compact===true
  const manual=!checkpoint,partial=data.extras.scope==='new-songs',includeKey=!!data.extras.ai?.api_key
  const revision=manual?localStorage.getItem(REVISION):checkpoint.revision
  const fingerprint=manual?await digest({...data,state:{...data.state,progress:sharedProgress(data.state.progress)},
    songs:data.songs.map(({desktopCloudUploadPending,desktopCloudImportId,...song})=>song)}):checkpoint.fingerprint
  if(manual){
    const recovered=await resumeReceipts(settings,signal)
    const prior=recovered.find(r=>r.name.startsWith(compact?'UTA4-':'UTA-') && r.fingerprint===fingerprint && r.includeKey===includeKey && r.partial===partial)
    if(prior)return {resumed:true,name:prior.name,uploaded:0,reused:0,uploadedBytes:0,songs:data.songs.length}
  }
  const config = normalizedWebDav(settings), descriptors = []
  let uploaded = 0, reused = 0, uploadedBytes = 0
  signal?.throwIfAborted()
  const { xml } = await bridge().webDav('directory', { config, create: true })
  signal?.throwIfAborted()
  const directory=webDavEntries(xml,config.url,null,true)
  for (const [index, record] of data.songs.entries()) {
    signal?.throwIfAborted()
    report({ phase: `处理音频 ${index + 1}/${data.songs.length}`, title: record.title })
    let audio = null
    if (record.lyricsOnly) {
      if (record.audioBlob?.size || record.cloudPending) throw new Error(`《${record.title}》的纯歌词标记与音频不一致。`)
    } else if (record.audioBlob instanceof Blob && record.audioBlob.size) {
      const id = await stage(record.audioBlob, signal, report)
      try {
        const { sha256, size } = await bridge().webDav('digest', { id })
        audio = { name: `_uta-audio-${sha256}.bin`, sha256, size, type: record.audioBlob.type || '' }
        if (await remoteAudio(config, audio, signal)) reused++
        else {
          signal?.throwIfAborted()
          await bridge().webDav('upload', { config, id, name: audio.name }); uploaded++; uploadedBytes += size
        }
      } finally { await bridge().webDav('release', { id }) }
    } else {
      audio = validateCloudAudio(record.cloudAudio)
      if (!record.cloudPending || record.cloudAudio.origin !== config.url) throw new Error(`《${record.title}》音频尚未下载，请先从原云目录下载，才能迁移目录。`)
      if (!await remoteAudio(config, audio, signal)) throw new Error(`《${record.title}》的云音频已不存在，请从原设备重新上传。`)
      reused++
    }
    descriptors.push(cloudAudioSong(record, audio))
  }
  signal?.throwIfAborted()
  const catalog = { version: 2, songs: descriptors }
  songsFromCloudCatalog(catalog, config.url)
  const state={...data.state,progress:sharedProgress(data.state.progress)}
  const core=createLearningBackup([],state)
  let snapshot = createCloudBackup(core, { ...data.extras, catalog, version: 3 }, data.avatar)
  const inspection = await inspectCloudBackup(snapshot)
  if (!inspection.cloudCatalog) throw new Error('快照协议校验失败。')
  let assetBytes=0
  if(compact){
    const packed=await packCompact({...data,state},descriptors)
    snapshot=packed.file
    for(const [name,blob] of packed.assets){
      signal?.throwIfAborted()
      const found=directory.filter(f=>f.name===name)
      if(found.length){
        if(found.length!==1||found[0].size!==blob.size)throw Error('云端精简附件大小异常或重名，已停止上传。')
        continue
      }
      const id=await stage(blob,signal,report)
      try{
        signal?.throwIfAborted()
        if(!active())throw Error('同步已暂停。')
        await bridge().webDav('upload',{config,id,name})
        assetBytes+=blob.size
      }finally{await bridge().webDav('release',{id})}
    }
  }
  const name=snapshotName(localStorage,compact)
  const id=await stage(snapshot,signal,report)
  try {
    const {sha256,size}=await bridge().webDav('digest',{id})
    const r={verified:false,sha256,size,revision,fingerprint,includeKey,partial,manual}
    signal?.throwIfAborted()
    if(!active())throw Error('同步已暂停。')
    remember(config,localStorage,name,r)
    report({phase:'提交资料快照',title:name})
    await bridge().webDav('upload',{config,id,name})
    report({phase:'回读并核对快照'})
    const etag=await verifySnapshot(config,name,r,{signal})
    confirmReceipt(config,name,r,etag)
  } finally {await bridge().webDav('release',{id})}
  return { name, uploaded, reused, uploadedBytes, totalBytes:uploadedBytes+assetBytes+snapshot.size, songs: descriptors.length }
}

export async function downloadCloudFile(settings, name, { signal, expected, report = () => {} } = {}) {
  const config = normalizedWebDav(settings)
  signal?.throwIfAborted()
  const transfer=await bridge().webDav('download',{config,name,expected})
  const file=await readStaged(transfer,signal,report)
  const blob=expected?.type ? file.slice(0,file.size,expected.type) : file
  blob.webDavOrigin=config.url
  return expandIfNeeded(config,name,blob,signal,report)
}
export async function previewCrossPlatformSnapshot(config, name, options) {
  const file = await downloadCloudFile(config, name, options), inspection = await inspectCloudBackup(file)
  if (!inspection.cloudCatalog) throw new Error('此文件不是受支持的跨端快照，请先升级另一端后重新上传。')
  return { ...inspection, snapshotName: name, origin: normalizedWebDav(config).url }
}

export async function downloadPendingAudio(settings, songId, options = {}) {
  const record = await loadLocalSong(songId), config = normalizedWebDav(settings)
  if (!record?.cloudPending || !record.cloudAudio) throw new Error('这首歌没有待下载音频。')
  if (record.cloudAudio.origin !== config.url) throw new Error('当前目录与该音频的来源不同，请切回恢复快照时的云目录。')
  const ref = validateCloudAudio(record.cloudAudio)
  const audioBlob = await downloadCloudFile(config, ref.name, { ...options, expected: ref })
  options.signal?.throwIfAborted()
  const updated = await attachDownloadedCloudAudio(songId, { ...ref, origin: config.url }, audioBlob, options.signal)
  if (!updated) throw new Error('歌曲已变化或音频已下载，请刷新待下载列表。')
  return updated
}

const statsKey='uta-desktop-cloud-study-stats-v1'
export function savedStudyStats(){
  const raw=localStorage.getItem(statsKey)
  return raw===null?{}:{studyStats:JSON.parse(raw)}
}
const recoveryKeys=[...MERGE_KEYS,...Object.values(BACKUP_STORAGE_KEYS),'uta-local-profile-v1',
  'uta-recent-learn-v1','uta-recent-sing-v1','uta-pending-ai-imports-v1','uta-cross-restore-pending-v1']

// Before rendering or starting a scheduler, replay the original bytes and the
// local-only revision state. The marker is the commit point, removed last.
export async function recoverDesktopRestore(){
  const point=await bridge().webDav('recoveryStatus')
  if(!point?.autoRecover)return false
  const transfer=await bridge().webDav('openRecovery')
  const backup=await inspectCloudBackup(await readStaged(transfer))
  const {extras,avatar}=backup
  const meta=transfer.recoveryState
  const keys=Object.hasOwn(meta?.before||{},statsKey)?[...recoveryKeys,statsKey]:recoveryKeys
  if(backup.cloudCatalog || meta?.version!==1 || !meta.before ||
    !keys.every(k=>meta.before[k]===null||typeof meta.before[k]==='string'))throw Error('恢复点格式错误。')
  const previousAi=await bridge().webDav('loadRecoveryAi')
  if(!previousAi)throw Error('缺少加密恢复记录。')
  const songs=songsFromLearningBackup(backup).map(song=>({
    ...song,...(meta.pending?.includes(song.id)?{desktopCloudUploadPending:true}:{})
  }))
  for(const k of keys)if(localStorage.getItem(k)!==meta.before[k])localStorage.removeItem(k)
  await replaceLocalSongs(songs)
  await saveLocalProfile({...extras.profile,avatarStored:!!avatar},avatar)
  await replaceLyricChats(extras.chats)
  if(meta.applyAi)await saveAiSettings(previousAi)
  for(const k of keys){
    if(meta.before[k]===null)localStorage.removeItem(k)
    else localStorage.setItem(k,meta.before[k])
  }
  await bridge().webDav('restoreFinish')
  return true
}

// Full restore spans IndexedDB, localStorage and the encrypted key store. The durable
// snapshot is written first; a recovery marker remains if the process is interrupted.
export async function restoreCrossPlatformSnapshot(inspection, localState, { aiPolicy = 'keep', signal, report = () => {} } = {}) {
  if (!inspection.cloudCatalog || !['keep', 'snapshot'].includes(aiPolicy)) throw new Error('恢复参数无效。')
  if (inspection.extras.scope === 'new-songs') throw new Error('自动上传的快照只能添加新歌。')
  signal?.throwIfAborted()
  if (await bridge().webDav('recoveryStatus')) throw new Error('上次恢复尚未完成，请先在数据管理中恢复原恢复点。')
  const previousSongs = await loadLocalSongs(), previous = await collectCloudExtras(true)
  const keys = [...recoveryKeys,statsKey]
  const storage = Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)]))
  const records = await reuseCloudAudio(inspection.catalogSongs, previousSongs, digestAudio, signal)
  const progress = preserveDesktopPreferences(inspection.manifest.progress, localState.progress)
  // Hidden annotations are a desktop preference, but token indices can change
  // across devices. Retain them only when the exact line and token still match.
  progress.hiddenReadings = Object.fromEntries(Object.entries(localState.progress.hiddenReadings || {}).filter(([key]) => {
    const match = key.match(/^(.*):(-?\d+):(-?\d+)$/)
    if (!match) return false
    const [, songId, lineId, index] = match
    const oldLine = localState.annotations[songId]?.find(line => line.id === Number(lineId))
    const newLine = inspection.manifest.annotations[songId]?.find(line => line.id === Number(lineId))
    const oldToken = oldLine?.tokens.find(token => token.index === Number(index))
    const newToken = newLine?.tokens.find(token => token.index === Number(index))
    return oldLine?.text === newLine?.text && oldToken && newToken && oldToken.surface === newToken.surface && oldToken.reading === newToken.reading
  }))
  const restoredState = { ...inspection.manifest, progress }
  const safeExtras = structuredClone(previous.extras)
  if (safeExtras.ai) delete safeExtras.ai.api_key
  safeExtras.desktopRecovery = {keepAi:true}
  const recoveryState = {version:1,applyAi:aiPolicy==='snapshot',before:storage,
    pending:previousSongs.filter(s=>s.desktopCloudUploadPending).map(s=>s.id) }
  const recovery = createCloudBackup(createLearningBackup(previousSongs, localState), safeExtras, previous.avatar)
  await inspectCloudBackup(recovery)
  report({ phase: '保存恢复前快照' })
  let snapshot
  try{
    snapshot=await saveRestoreSnapshot(recovery,bridge(),percent=>report({phase:'保存恢复前快照',done:percent,total:100}))
  }catch(error){
    if(/ENOSPC|disk full|空间不足/i.test(error.message))throw Error('磁盘空间不足，无法保存恢复点。本机资料未修改。')
    throw error
  }
  signal?.throwIfAborted()
  const applyExtras = async (extras, avatar, applyAi) => {
    await saveLocalProfile({ ...extras.profile, avatarStored: Boolean(avatar) }, avatar)
    await replaceLyricChats(extras.chats)
    if (applyAi && extras.ai) await saveAiSettings({ ...extras.ai, api_key: extras.ai.api_key || '', rememberKey: Boolean(extras.ai.rememberKey && extras.ai.api_key) })
    for (const [field, key] of [['learn', 'uta-recent-learn-v1'], ['sing', 'uta-recent-sing-v1']]) {
      if (typeof extras.recent?.[field] === 'string') localStorage.setItem(key, extras.recent[field]); else localStorage.removeItem(key)
    }
  }
  let restoreStarted = false
  try {
    if(keys.some(k=>localStorage.getItem(k)!==storage[k]))throw Error('本机资料已变化，请重新预览。')
    const ai={...previous.extras.ai}
    if(!ai.rememberKey)ai.api_key=''
    await bridge().webDav('restoreBegin', { name:snapshot.name,ai,autoRecover:true,recoveryState })
    restoreStarted = true
    localStorage.setItem('uta-cross-restore-pending-v1', 'true')
    report({ phase: '恢复学习资料，请勿关闭程序' })
    await replaceLocalSongs(records)
    for (const [field, key] of Object.entries(BACKUP_STORAGE_KEYS)) localStorage.setItem(key, JSON.stringify(restoredState[field] || {}))
    if(inspection.extras.syncV2){
      const values=collectionWrites(inspection.extras.syncV2,localCollections(localStorage).lists,new Set(records.map(x=>x.id)))
      for(const [key,value] of Object.entries(values))localStorage.setItem(key,value)
    } else {
      const old=JSON.parse(localStorage.getItem(MERGE_KEY)||'null')
      if(old)localStorage.setItem(MERGE_KEY,JSON.stringify({...old,lines:[]}))
    }
    if(inspection.extras.studyStats)localStorage.setItem(statsKey,JSON.stringify(inspection.extras.studyStats))
    await applyExtras(inspection.extras, inspection.avatar, aiPolicy === 'snapshot')
    localStorage.removeItem('uta-pending-ai-imports-v1')
    localStorage.removeItem('uta-cross-restore-pending-v1')
    await bridge().webDav('restoreFinish')
    return { snapshot, records, pending: records.filter(song => song.cloudPending).length }
  } catch (failure) {
    if (!restoreStarted) throw failure
    try {
      for(const k of keys)if(localStorage.getItem(k)!==storage[k])localStorage.removeItem(k)
      await replaceLocalSongs(previousSongs)
      await applyExtras(previous.extras, previous.avatar, aiPolicy === 'snapshot')
      for (const [key, value] of Object.entries(storage)) { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value) }
      await bridge().webDav('restoreFinish')
    } catch { throw Object.assign(Error('回滚未完成，请腾出空间并重新打开 UTA。'),{recoveryRequired:true}) }
    throw new Error(`恢复失败，已回滚原数据。恢复点：${snapshot.path}。${failure.message || ''}`)
  }
}
