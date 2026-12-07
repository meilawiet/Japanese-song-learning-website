import { BACKUP_STORAGE_KEYS } from './learningBackup.js'
import { loadLocalSongs, replaceLocalSongs } from './localSongStore.js'

// 中文说明：只接收云目录中本机没有的歌曲ID；已有歌曲及其音频、歌词、人工修改始终保留。
export function planCloudSongImport(previousSongs, previousState, manifest) {
  const existing = new Set(previousSongs.map(song => song.id))
  const added = manifest.songs.filter(song => !existing.has(song.id))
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
  return { songs: [...previousSongs, ...added], state, added: added.length, skipped: manifest.songs.length - added.length }
}

// 中文说明：失败时回滚歌曲与五类学习存储。适配器用于隔离测试，不需要真实云盘或用户歌曲。
export async function importCloudSongs(inspection, adapters = {}) {
  if (!inspection.cloudCatalog) throw new Error('仅支持从当前云端歌曲目录添加新歌。')
  const loadSongs = adapters.loadSongs || loadLocalSongs
  const replaceSongs = adapters.replaceSongs || replaceLocalSongs
  const storage = adapters.storage || localStorage
  const previousSongs = await loadSongs()
  const raw = Object.fromEntries(Object.entries(BACKUP_STORAGE_KEYS).map(([field, key]) => [field, storage.getItem(key)]))
  // 中文说明：损坏的本机记录必须直接报错，不能当作空记录后覆盖。
  const previousState = Object.fromEntries(Object.entries(raw).map(([field, value]) => [field, value === null ? {} : JSON.parse(value)]))
  const plan = planCloudSongImport(previousSongs, previousState, inspection.manifest)
  if (!plan.added) return { added: 0, skipped: plan.skipped }
  try {
    await replaceSongs(plan.songs)
    for (const [field, key] of Object.entries(BACKUP_STORAGE_KEYS)) storage.setItem(key, JSON.stringify(plan.state[field]))
  } catch (failure) {
    try {
      await replaceSongs(previousSongs)
      for (const [field, key] of Object.entries(BACKUP_STORAGE_KEYS)) {
        if (raw[field] === null) storage.removeItem(key)
        else storage.setItem(key, raw[field])
      }
    } catch { throw new Error('添加新歌与回滚未完成，请保留本机数据，不要清除应用资料。') }
    throw failure
  }
  return { added: plan.added, skipped: plan.skipped }
}
