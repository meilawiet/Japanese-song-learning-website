import { BACKUP_STORAGE_KEYS, checkState } from './learningBackup.js'
import { appendCloudSongs, removeInterruptedCloudSongs, loadLocalSongs } from './localSongStore.js'

const SONG_PROGRESS_MAPS = ['learnedBySong', 'lyricSnapshots', 'lyricEditsBySong', 'songSettings']
const SONG_LEARNING_MAPS = ['annotations', 'aiReviews', 'sentenceExplanations', 'artworkOverrides']
const STORAGE_KEYS = Object.values(BACKUP_STORAGE_KEYS)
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
  for (const { key, before, after } of journal.changes) {
    if (localStorage.getItem(key) !== after) continue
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

export function readCloudImportStorage(localState) {
  const before = Object.fromEntries(STORAGE_KEYS.map(key => [key, localStorage.getItem(key)]))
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

export async function importNewCloudSongs(inspection, { before, current }, { signal, report = () => {} } = {}) {
  if (!inspection.cloudCatalog) throw new Error('此文件不是跨端快照 v3。')
  signal?.throwIfAborted()
  const localSongs = await loadLocalSongs()
  if (localSongs.some(song => !song || typeof song.id !== 'string' || !song.id || !Array.isArray(song.lines))) {
    throw new Error('本机歌曲库中有无法读取的歌曲，未导入。')
  }
  const records = newCloudSongs(inspection.catalogSongs, localSongs.map(song => song.id))
  const skipped = inspection.catalogSongs.length - records.length
  if (!records.length) return { records, skipped, pending: 0 }

  const ids = records.map(song => song.id)
  const state = mergeNewCloudSongLearning(current, inspection.manifest, ids)
  const changes = Object.entries(BACKUP_STORAGE_KEYS).flatMap(([field, key]) => {
    const after = JSON.stringify(state[field])
    return after === JSON.stringify(current[field]) ? [] : [{ key, before: before[key], after }]
  })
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
    await appendCloudSongs(records, journal.id)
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
  return { records, state, skipped, pending: records.filter(song => song.cloudPending).length }
}
