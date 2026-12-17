export const RECENT_SONGS_KEY = 'uta-recent-songs-v1'
export const MAX_CLOUD_RECENT_SONGS = 1000
export const MAX_RECENT_SONG_ID_LENGTH = 128

export function isValidCloudRecentSongIds(ids) {
  return Array.isArray(ids)
    && ids.length <= MAX_CLOUD_RECENT_SONGS
    && ids.every(id => typeof id === 'string' && id.length > 0 && id.length <= MAX_RECENT_SONG_ID_LENGTH)
}

export function normalizeRecentSongIdsForCloud(ids, validSongIds = null) {
  if (!Array.isArray(ids)) return []
  const allowed = validSongIds == null ? null : (validSongIds instanceof Set ? validSongIds : new Set(validSongIds))
  const seen = new Set()
  const result = []
  for (const id of ids) {
    if (typeof id !== 'string' || !id || id.length > MAX_RECENT_SONG_ID_LENGTH) continue
    if (allowed && !allowed.has(id)) continue
    if (seen.has(id)) continue
    seen.add(id)
    result.push(id)
    if (result.length >= MAX_CLOUD_RECENT_SONGS) break
  }
  return result
}

export function readRecentSongIds(storage, previousId) {
  try {
    const saved = JSON.parse(storage.getItem(RECENT_SONGS_KEY))
    if (Array.isArray(saved)) return [...new Set(saved.filter(id => typeof id === 'string' && id))]
  } catch {
    // 旧版本只有最后打开的一首，升级时从这首开始记录。
  }
  return typeof previousId === 'string' && previousId ? [previousId] : []
}

export function rememberRecentSong(ids, songId) {
  if (typeof songId !== 'string' || !songId) return ids
  return ids[0] === songId ? ids : [songId, ...ids.filter(id => id !== songId)]
}

export function removeRecentSong(ids, songId) {
  if (!Array.isArray(ids) || !ids.includes(songId)) return ids
  return ids.filter(id => id !== songId)
}

// 默认只添加新歌模式：保留本机顺序在前，把本次新增歌曲中出现在云端的按云端顺序追加到末尾。
export function mergeAddedRecentSongIds(localIds, cloudIds, addedSongIds) {
  const base = normalizeRecentSongIdsForCloud(localIds)
  if (!Array.isArray(cloudIds) || !cloudIds.length) return base
  const added = addedSongIds instanceof Set ? addedSongIds : new Set(addedSongIds || [])
  if (!added.size) return base
  const existing = new Set(base)
  const appended = []
  for (const id of normalizeRecentSongIdsForCloud(cloudIds)) {
    if (added.has(id) && !existing.has(id)) {
      existing.add(id)
      appended.push(id)
    }
  }
  return appended.length ? normalizeRecentSongIdsForCloud([...base, ...appended]) : base
}

export function saveRecentSongIds(storage, ids, options = {}) {
  const cleaned = normalizeRecentSongIdsForCloud(ids)
  const serialized = JSON.stringify(cleaned)
  if (options.strict) {
    storage.setItem(RECENT_SONGS_KEY, serialized)
    return true
  }
  try {
    storage.setItem(RECENT_SONGS_KEY, serialized)
    return true
  } catch {
    // 本机存储暂不可用时，仍可在当前会话展示最近歌曲。
    return false
  }
}

// 先排除已不在库中的歌曲，再从历史中取前三首。
export function recentLibrarySongs(songs, ids) {
  const byId = new Map(songs.filter(song => !song.isDemo).map(song => [song.id, song]))
  return ids.map(id => byId.get(id)).filter(Boolean).slice(0, 3)
}

// 播放历史仅保存在本机，不从最近学习或云端进度推断播放行为。
const PLAYED_KEY = 'uta-played-songs-v1'
export function readPlayedIds(storage) {
  try { return normalizeRecentSongIdsForCloud(JSON.parse(storage.getItem(PLAYED_KEY))) }
  catch { return [] }
}
export function updatePlayedIds(storage, id, remove = false) {
  const ids = readPlayedIds(storage)
  if (!remove && ids[0] === id) return
  const rest = ids.filter(value => value !== id)
  const next = remove ? rest : normalizeRecentSongIdsForCloud([id, ...rest])
  try { storage.setItem(PLAYED_KEY, JSON.stringify(next)) }
  catch { /* 历史存储不可用时不打断播放。 */ }
}
