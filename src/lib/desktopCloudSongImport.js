import { MERGE_KEY, MERGE_KEYS, captureMerge, planMerge, validateMerge } from './desktopMerge.js'
import { identifySongs, localAudioHashes } from './desktopCloudIdentity.js'
import { BACKUP_STORAGE_KEYS, checkState } from './learningBackup.js'
import { appendCloudSongs, removeInterruptedCloudSongs, loadLocalSongs } from './localSongStore.js'

const SONG_PROGRESS_MAPS = ['learnedBySong', 'lyricSnapshots', 'lyricEditsBySong', 'songSettings']
const SONG_LEARNING_MAPS = ['annotations', 'aiReviews', 'sentenceExplanations', 'artworkOverrides']
const STORAGE_KEYS = [...Object.values(BACKUP_STORAGE_KEYS), ...MERGE_KEYS]
const JOURNAL_DB = 'uta-desktop-song-import'
const JOURNAL_STORE = 'rollback'
const JOURNAL_KEY = 'pending'

export function newCloudSongs(remoteSongs, localSongIds) {
  const existing = new Set(localSongIds)
  return remoteSongs.filter(song => !existing.has(song.id))
}

export function mergeNewCloudSongLearning(local, remote, songIds) {
  const newIds = new Set(songIds)
  const addEntries = (current, incoming, matches) => {
    const additions = Object.entries(incoming || {}).filter(([key]) => matches(key) && !Object.hasOwn(current || {}, key))
    return additions.length ? { ...current, ...Object.fromEntries(additions) } : current
  }
  const bySong = id => newIds.has(id)
  const progress = { ...local.progress }
  const cloud = remote.progress
  for (const field of SONG_PROGRESS_MAPS) {
    const records = addEntries(progress[field], cloud[field], bySong)
    if (records) progress[field] = records
  }
  // Split at the last two colons, since a valid song ID may itself contain colons.
  progress.corrections = addEntries(progress.corrections, cloud.corrections, key => {
    const match = /^(.*):-?\d+:-?\d+$/.exec(key)
    return Boolean(match && newIds.has(match[1]))
  })
  const reviewed = new Set(progress.reviewItems.map(item => JSON.stringify([item.songId, item.lineId])))
  progress.reviewItems = [...progress.reviewItems]
  for (const item of cloud.reviewItems) {
    const key = JSON.stringify([item.songId, item.lineId])
    if (!newIds.has(item.songId) || reviewed.has(key)) continue
    progress.reviewItems.push(item)
    reviewed.add(key)
  }
  const favorites = new Set(progress.favoriteSongIds)
  progress.favoriteSongIds = [...progress.favoriteSongIds]
  for (const id of cloud.favoriteSongIds) {
    if (!newIds.has(id) || favorites.has(id)) continue
    progress.favoriteSongIds.push(id)
    favorites.add(id)
  }
  const state = { ...local, progress }
  for (const field of SONG_LEARNING_MAPS) state[field] = addEntries(local[field], remote[field], bySong)
  return state
}

async function journalOperation(mode, action) {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open(JOURNAL_DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(JOURNAL_STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(JOURNAL_STORE, mode, { durability: 'strict' })
      const request = action(transaction.objectStore(JOURNAL_STORE))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error || new Error('导入恢复记录无法保存。'))
    })
  } finally { database.close() }
}

function clearJournal() {
  return journalOperation('readwrite', store => store.delete(JOURNAL_KEY))
}

async function rollbackImport(journal) {
  // Only remove records created by this operation. Other library writes may
  // have created a record with the same ID before an interrupted insert.
  await removeInterruptedCloudSongs(journal.ids, journal.id)
  // Release quota before restoring values. A null key may be an interrupted rollback.
  for(const {key,after} of journal.changes)if(localStorage.getItem(key)===after)localStorage.removeItem(key)
  for (const { key, before } of journal.changes) {
    if (localStorage.getItem(key) !== null) continue
    if (before === null) localStorage.removeItem(key)
    else localStorage.setItem(key, before)
  }
  await clearJournal()
}

export async function recoverInterruptedCloudSongImport() {
  const journal = await journalOperation('readonly', store => store.get(JOURNAL_KEY))
  if (!journal) return
  if (typeof journal.id !== 'string' || !Array.isArray(journal.ids) || !journal.ids.every(id => typeof id === 'string' && id.startsWith('local-'))
    || !Array.isArray(journal.changes) || !journal.changes.every(change => STORAGE_KEYS.includes(change?.key)
      && (change.before === null || typeof change.before === 'string') && typeof change.after === 'string')) {
    throw new Error('导入恢复记录无法读取。')
  }
  await rollbackImport(journal)
}

export function readCloudImportStorage(localState={
  progress:{learnedBySong:{},reviewItems:[],favoriteSongIds:[],corrections:{},meaningOverrides:{}},
  annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}
}, storage=localStorage) {
  const before = Object.fromEntries(STORAGE_KEYS.map(key => [key, storage.getItem(key)]))
  const current = { ...localState }
  try {
    for (const [field, key] of Object.entries(BACKUP_STORAGE_KEYS)) {
      if (before[key] === null) continue
      const parsed = JSON.parse(before[key])
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid stored data')
      current[field] = field === 'progress' ? { ...localState.progress, ...parsed } : parsed
    }
    // Validation may normalize legacy speeds. Validate a copy so no local
    // preferences are changed by adding songs.
    checkState(structuredClone(current))
  } catch (error) {
    throw new Error('本机学习资料无法读取，请先检查数据管理中的备份。', { cause: error })
  }

  return { before, current }
}

export async function importCloudSongs(inspection, options={}) {
  const {storage=localStorage,loadSongs=loadLocalSongs,signal,digest,expected,merge,preview,replaceSongs,report=()=>{}}=options
  const {before,current}=options.local || readCloudImportStorage(undefined,storage)
  if(!inspection.cloudCatalog) throw Error('此文件不是跨端快照 v3。')
  signal?.throwIfAborted()
  const localSongs=await loadSongs()
  const remote=inspection.catalogSongs
  const hashes=await localAudioHashes(localSongs,remote,digest)
  const identity=identifySongs(localSongs,remote,hashes)
  const records=identity.added, ids=records.map(x=>x.id)
  const skipped=remote.length-records.length
  const state=mergeNewCloudSongLearning(current,inspection.manifest,ids)
  // A partial annotation cache cannot prove the identity of every line.
  // Bootstrap missing lyric snapshots directly from newly validated records.
  if(records.length){
    state.progress.lyricSnapshots={...state.progress.lyricSnapshots}
    for(const song of records)state.progress.lyricSnapshots[song.id]??={
      lines:song.lines.map(({id,text})=>({id,text}))
    }
  }
  const songs=[...localSongs,...records]
  // Freeze the revision store used by planning. Check it again before writing.
  const snapshot={getItem:k=>before[k]??null}
  const plan=planMerge(songs,state.progress,inspection,identity,snapshot)
  const fingerprint=JSON.stringify([before,localSongs.map(s=>[s.id,s.title,s.artist,s.lines,hashes.get(s.id)]),ids,plan.writes,plan.summary])
  const token=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fingerprint)))).join('.')
  const summary={added:records.length,ids,skipped,matched:identity.matched,conflicts:identity.conflicts,merge:plan.summary,token}
  if(preview)return summary
  if(expected && token!==expected.token) throw Error('资料已变化，请重新预览后再操作。')
  if(!records.length && !merge)return {...summary,records,state,pending:0}
  const writes={}
  if(merge){
    state.progress.learnedBySong=plan.learnedBySong
    Object.assign(writes,plan.writes)
  }else if(inspection.extras?.syncV2){
    const incoming=inspection.extras.syncV2.lines.filter(x=>ids.includes(x.song)&&!current.progress.learnedBySong?.[x.song])
    const evidence=captureMerge(songs,state.progress,snapshot)
    const index=new Map(evidence.lines.map(x=>[JSON.stringify([x.song,x.line]),x]))
    for(const row of incoming)index.set(JSON.stringify([row.song,row.line]),row)
    evidence.lines=[...index.values()]
    writes[MERGE_KEY]=JSON.stringify(validateMerge(evidence,songs,state.progress))
  }
  checkState(structuredClone(state))
  for(const [field,key] of Object.entries(BACKUP_STORAGE_KEYS)){
    const after=JSON.stringify(state[field])
    if(after!==JSON.stringify(current[field]))writes[key]=after
  }
  const changes=Object.entries(writes).filter(([key,value])=>value!==before[key])
    .map(([key,after])=>({key,before:before[key],after}))
  const changed=()=>STORAGE_KEYS.some(key=>storage.getItem(key)!==before[key])
  if(changed())throw Error('本机学习资料刚有变化，请重新预览。')
  // The desktop store uses its durable append journal. Alternate stores
  // support atomic replacement of their song array and the same write set.
  if(replaceSongs){
    try{
      if(records.length)await replaceSongs(songs)
      for(const {key,after} of changes)storage.setItem(key,after)
    }catch(error){
      if(records.length)await replaceSongs(localSongs)
      for(const {key,before,after} of changes)if(storage.getItem(key)===after){
        if(before===null)storage.removeItem(key)
        else storage.setItem(key,before)
      }
      throw error
    }
    return {...summary,state,records}
  }
  const journal = { id: crypto.randomUUID(), ids, changes }
  signal?.throwIfAborted()
  report({ phase: '保存导入恢复记录' })
  try {
    await journalOperation('readwrite', store => store.add(journal, JOURNAL_KEY))
  } catch (error) {
    throw new Error('无法保存导入恢复记录，歌曲尚未写入。请检查本机存储空间或重启 UTA 后重试。', { cause: error })
  }

  try {
    signal?.throwIfAborted()
    report({ phase: '正在添加新歌，请勿关闭程序', committing: true })
    if(records.length)await appendCloudSongs(records, journal.id)
    if (STORAGE_KEYS.some(key => localStorage.getItem(key) !== before[key])) {
      throw new Error('本机学习资料刚有变化，请重新预览快照后再导入。')
    }
    for (const { key, after } of changes) localStorage.setItem(key, after)
    await clearJournal()
  } catch (error) {
    try { await rollbackImport(journal) }
    catch (rollbackError) {
      const failure = new Error('新歌导入中断。恢复记录保存在本机数据目录，重新打开 UTA 时会再次恢复。', { cause: rollbackError })
      failure.recoveryRequired = true
      throw failure
    }
    if (error.name === 'AbortError') throw error
    throw new Error('新歌导入失败，已恢复原有歌曲和学习资料。' + (error.name === 'QuotaExceededError'
      ? ' 本机存储空间不足。' : error.message ? ' ' + error.message : ''), { cause: error })
  }
  return { ...summary, records, state, skipped, pending: records.filter(song => song.cloudPending).length }
}
