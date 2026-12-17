import {identifySongs,localAudioHashes} from './cloudIdentity.js'
import {MERGE_KEY,MERGE_KEYS,planMerge,validateMerge} from './cloudMerge.js'
import { BACKUP_STORAGE_KEYS } from './learningBackup.js'
import { loadLocalSongs, replaceLocalSongs } from './localSongStore.js'
import { RECENT_SONGS_KEY, mergeAddedRecentSongIds, readRecentSongIds, saveRecentSongIds } from './recentSongs.js'

// 中文说明：只接收云目录中本机没有的歌曲ID；已有歌曲及其音频、歌词、人工修改始终保留。
export function planCloudSongImport(previousSongs, previousState, manifest, identity=identifySongs(previousSongs,manifest.songs)) {
  // 原先只按编号筛选，异号同曲会重复加入。
  // const added = manifest.songs.filter(song => !existing.has(song.id))
  const added = identity.added
  const ids = new Set(added.map(song => song.id))
  const chosen = value => Object.fromEntries(Object.entries(value || {}).filter(([id]) => ids.has(id)))
  const progress = { ...previousState.progress }
  // 中文说明：只导入新歌的学习资料，不采纳云端全局偏好或覆盖本机词义与熟词本。
  for (const field of ['learnedBySong', 'lyricSnapshots', 'lyricEditsBySong', 'songSettings']) {
    // 中文说明：本机即使只残留这首歌的学习记录，也优先保留，避免重新导歌抹掉旧进度。
    progress[field] = { ...chosen(manifest.progress?.[field]), ...progress[field] }
  }
  progress.corrections = { ...Object.fromEntries(Object.entries(manifest.progress?.corrections || {}).filter(([key]) => added.some(song => key.startsWith(song.id + ':')))), ...progress.corrections }
  progress.reviewItems = [...(progress.reviewItems || []), ...(manifest.progress?.reviewItems || []).filter(item => ids.has(item.songId))]
  progress.favoriteSongIds = [...new Set([...(progress.favoriteSongIds || []), ...(manifest.progress?.favoriteSongIds || []).filter(id => ids.has(id))])]
  const state = { ...previousState, progress }
  for (const field of ['annotations', 'aiReviews', 'sentenceExplanations', 'artworkOverrides']) {
    state[field] = { ...chosen(manifest[field]), ...previousState[field] }
  }
  return { songs: [...previousSongs, ...added], state, added: added.length, skipped: manifest.songs.length - added.length, addedIds: ids }
}

// 中文说明：失败时逐项独立回滚歌曲、五类学习存储与最近学习顺序，避免单步二次失败跳过其余键。
export async function importCloudSongs(inspection, adapters = {}) {
  if (!inspection.cloudCatalog) throw new Error('仅支持从当前云端歌曲目录添加新歌。')
  const loadSongs = adapters.loadSongs || loadLocalSongs
  const replaceSongs = adapters.replaceSongs || replaceLocalSongs
  const storage = adapters.storage || localStorage
  const syncRecentSongs = adapters.syncRecentSongs !== false
  const previousSongs = await loadSongs()
  // 重新读取并计算，预览本身不写歌曲、学习进度或同步状态。
  const hashes=await localAudioHashes(previousSongs,inspection.manifest.songs,adapters.digestAudio)
  const identity=identifySongs(previousSongs,inspection.manifest.songs,hashes)
  const originals=Object.fromEntries(MERGE_KEYS.map(key=>[key,storage.getItem(key)]))
  const raw = Object.fromEntries(Object.entries(BACKUP_STORAGE_KEYS).map(([field, key]) => [field, storage.getItem(key)]))
  const rawRecent = syncRecentSongs ? storage.getItem(RECENT_SONGS_KEY) : null
  // 中文说明：损坏的本机记录必须直接报错，不能当作空记录后覆盖。
  const previousState = Object.fromEntries(Object.entries(raw).map(([field, value]) => [field, value === null ? {} : JSON.parse(value)]))
  const plan = planCloudSongImport(previousSongs, previousState, inspection.manifest,identity)
  // 原 const summary={added:plan.added,matched:identity.matched,blocked:identity.conflicts}
  // 预览仅列出实际通过同曲识别的新歌，展示与合并校验使用同一份本机结果，不改变云端格式。
  // 候选来自本机且能读到真实记录才显示掌握数，同批新增或多个版本时不猜测进度。
  const localIds=new Set(previousSongs.map(song=>song.id))
  const blocked=identity.conflicts.map(({candidate,...item})=>{
    const ids=previousState.progress?.learnedBySong?.[candidate]
    return localIds.has(candidate)&&Array.isArray(ids)?{...item,learned:new Set(ids).size}:item
  })
  const summary={added:plan.added,matched:identity.matched,blocked,
    newSongs:identity.added.map(({id,title,artist})=>({id,title,artist}))}
  const writes={}
  // 原 if(adapters.merge || adapters.preview)，只添加预览不计算跨端进度、熟词和歌单的合并方案。
  if(adapters.merge || (adapters.preview && !adapters.addOnlyPreview)){
    try{
      const result=planMerge(plan.songs,plan.state.progress,inspection,identity,storage)
      // 即使数量相同，具体撤销项目也可能已经变了。校验本机输入和拟写入内容。
      const check=JSON.stringify([originals,raw.progress,result.learnedBySong,result.writes])
      summary.token=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(check)))).join('-')
      summary.merge=result.summary
      plan.state.progress.learnedBySong=result.learnedBySong
      Object.assign(writes,result.writes)
    }catch(error){
      if(!adapters.preview)throw error
      summary.error='本机或云端同步记录异常，无法合并。'
    }
  }
  if(adapters.preview)return summary
  if(adapters.expected&&JSON.stringify(summary)!==JSON.stringify(adapters.expected))throw Error('资料已变化，请重新预览后再合并。')
  // 单独添加时只接收新歌的句子版本，避免旧快照复活刚撤销的掌握。
  if(!adapters.merge&&plan.added&&inspection.extras?.syncV2){
    const rows=validateMerge(inspection.extras.syncV2).lines.filter(x=>plan.addedIds.has(x.song)&&!previousState.progress.learnedBySong?.[x.song])
    if(rows.length){
      const data=originals[MERGE_KEY]===null?{version:1,lines:[],words:[],lists:[]}:validateMerge(JSON.parse(originals[MERGE_KEY]))
      data.lines=[...data.lines.filter(x=>!plan.addedIds.has(x.song)),...rows]
      writes[MERGE_KEY]=JSON.stringify(data)
    }
  }
  if (!plan.added && !adapters.merge) return { added: 0, skipped: plan.skipped }
  const cloudRecent = inspection.extras?.recent?.songs
  let nextRecent = null
  if (syncRecentSongs && Array.isArray(cloudRecent) && cloudRecent.length) {
    const localRecent = readRecentSongIds(storage, storage.getItem('uta-recent-learn-v1') || '')
    const merged = mergeAddedRecentSongIds(localRecent, cloudRecent, plan.addedIds)
    if (merged.length !== localRecent.length || merged.some((id, index) => id !== localRecent[index])) {
      nextRecent = merged
    }
  }
  const before={...originals,...Object.fromEntries(Object.entries(BACKUP_STORAGE_KEYS).map(([f,k])=>[k,raw[f]]))}
  if(adapters.merge&&Object.keys(before).some(k=>storage.getItem(k)!==before[k]))throw Error('本机数据已变化，请重新预览。')
  // 在预览、冲突和空操作检查之后才建立恢复点；只改进度时不复制歌曲库。
  await adapters.prepare?.({songs:plan.added?previousSongs:null,before:nextRecent?{...before,[RECENT_SONGS_KEY]:rawRecent}:before})
  try {
    // 没有新增歌曲时不重写音频库。
    if(plan.added)await replaceSongs(plan.songs)
    for(const [key,value] of Object.entries(writes))if(value!==originals[key])storage.setItem(key,value)
    for (const [field,key] of Object.entries(BACKUP_STORAGE_KEYS)){
      if(!plan.added&&field!=='progress')continue
      const value=JSON.stringify(plan.state[field])
      if(value!==raw[field])storage.setItem(key,value)
    }
    if (nextRecent) saveRecentSongIds(storage, nextRecent, { strict: true })
  } catch (failure) {
    let rollbackFailed = false
    if(plan.added)try { await replaceSongs(previousSongs) } catch { rollbackFailed = true }
    for(const key of Object.keys(writes)){
      try{
        if(storage.getItem(key)===originals[key])continue
        if(originals[key]===null)storage.removeItem(key)
        else storage.setItem(key,originals[key])
      }catch{rollbackFailed=true}
    }
    for (const [field, key] of Object.entries(BACKUP_STORAGE_KEYS)) {
      try {
        if (storage.getItem(key)===raw[field]) continue
        if (raw[field] === null) storage.removeItem(key)
        else storage.setItem(key, raw[field])
      } catch { rollbackFailed = true }
    }
    if (syncRecentSongs) {
      try {
        if (rawRecent === null) storage.removeItem(RECENT_SONGS_KEY)
        else storage.setItem(RECENT_SONGS_KEY, rawRecent)
      } catch { rollbackFailed = true }
    }
    if (rollbackFailed) throw new Error('添加新歌与回滚未完成，请保留本机数据，不要清除应用资料。')
    throw failure
  }
  return { added: plan.added, skipped: plan.skipped }
}
