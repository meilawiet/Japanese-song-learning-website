// 本机安全网独立存储；不导入云模块，不改变活跃库或任何云协议版本。
export const DEFAULT_TRASH_RETENTION_DAYS = 30
export const TRASH_DATABASE_NAME = 'uta-song-trash-v1'
const DAY = 86400000
// 兼容 Chrome 80 的 WebView；Blob 不经 JSON 序列化，原始字节完整保留。
function copy(value) {
  // Blob/File 均不可变，复用引用还能保留 File 的名称与修改时间；落盘由 IDB 结构化克隆。
  if (value instanceof Blob) return value
  if (Array.isArray(value)) return value.map(copy)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)]))
  return value
}
const without = (map = {}, id) => Object.fromEntries(Object.entries(map).filter(([key]) => key !== id && !key.startsWith(`${id}:`)))

// 同时识别单曲索引、单曲前缀键与带 songId 的数组，保留人工快照内部全部字段。
function select(value, id) {
  if (Array.isArray(value)) return value.filter(item => item === id || item?.songId === id)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => key === id || key.startsWith(`${id}:`)))
  return undefined
}
export function songStateSlice(state, id) {
  return Object.fromEntries(Object.entries(state).flatMap(([key, value]) => {
    const selected = key === 'progress' ? songStateSlice(value, id) : select(value, id)
    return selected === undefined ? [] : [[key, selected]]
  }))
}
export function removeSongState(state, id) {
  return Object.fromEntries(Object.entries(state).map(([key, value]) => [key,
    key === 'progress' ? removeSongState(value, id) : Array.isArray(value) ? value.filter(item => item !== id && item?.songId !== id)
      : value && typeof value === 'object' ? without(value, id) : value]))
}
export function restoreSongState(current, snapshot, id) {
  const next = removeSongState(current, id)
  for (const [key, value] of Object.entries(snapshot)) {
    next[key] = key === 'progress' ? restoreSongState(current.progress || {}, value, id)
      : Array.isArray(value) ? [...(next[key] || []), ...copy(value)] : { ...(next[key] || {}), ...copy(value) }
  }
  return next
}
export function packSongTrash(song, state, playlists = [], extras = {}, now = Date.now()) {
  if (!song?.id) throw new Error('找不到要移入回收站的歌曲。')
  const entry = copy({ id: song.id, song, state: songStateSlice(state, song.id), extras,
    memberships: playlists.filter(p => p.songIds.includes(song.id)).map(p => ({ id: p.id, index: p.songIds.indexOf(song.id) })),
    deletedAt: now, expiresAt: now + DEFAULT_TRASH_RETENTION_DAYS * DAY })
  entry.audioBytes = song.audioBlob?.size || 0
  entry.estimatedBytes = entry.audioBytes + new TextEncoder().encode(JSON.stringify(entry)).byteLength
  return entry
}
export function restoreTrashPlaylists(playlists, entry) {
  return playlists.map(playlist => {
    const membership = entry.memberships.find(item => item.id === playlist.id)
    if (!membership || playlist.songIds.includes(entry.id)) return playlist
    const songIds = [...playlist.songIds]
    songIds.splice(Math.min(membership.index, songIds.length), 0, entry.id)
    return { ...playlist, songIds }
  })
}
export const isTrashExpired = (entry, now = Date.now()) => Number.isFinite(entry.expiresAt) && entry.expiresAt <= now
export const remainingTrashDays = (entry, now = Date.now()) => Math.max(0, Math.ceil((entry.expiresAt - now) / DAY))

// 只在事务提交后返回，配额不足或事务中止不得误认为快照已落盘。
export async function trashTransaction(mode, action) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(TRASH_DATABASE_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('songs', { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return new Promise((resolve, reject) => {
    const tx = db.transaction('songs', mode)
    let request
    tx.oncomplete = () => { db.close(); resolve(request?.result) }
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('回收站保存失败，请检查可用空间。')) }
    try { request = action(tx.objectStore('songs')) } catch (error) { tx.abort(); reject(error) }
  })
}
export const listSongTrash = async () => ((await trashTransaction('readonly', store => store.getAll())) || []).sort((a,b) => b.deletedAt-a.deletedAt)
export const saveSongTrash = entry => trashTransaction('readwrite', store => store.add(entry))
export const deleteSongTrash = id => trashTransaction('readwrite', store => store.delete(id))
export const clearSongTrash = () => trashTransaction('readwrite', store => store.clear())
export async function purgeExpiredTrash(now = Date.now(), list = listSongTrash, remove = deleteSongTrash) {
  const expired = (await list()).filter(entry => isTrashExpired(entry, now))
  for (const entry of expired) await remove(entry.id)
  return expired.length
}
// 两个库不能跨库事务；始终先保存安全副本，任何失败均保留回收站供重试。
export async function moveSongToTrash(entry, adapters) {
  await (adapters.saveTrash || saveSongTrash)(entry)
  await adapters.removeActive(entry.id)
  try { await adapters.removeState(entry) } catch (error) {
    // 关联状态保存失败时尽力回滚活跃歌曲；无论回滚结果如何都保留安全副本。
    if (adapters.rollbackActive) await adapters.rollbackActive(copy(entry.song)).catch(() => {})
    throw error
  }
}
export async function restoreTrashedSong(entry, adapters) {
  if (isTrashExpired(entry)) throw new Error('这首歌曲已超过保留期限，请刷新回收站。')
  if ((await adapters.loadActive()).some(song => song.id === entry.id)) throw new Error('歌曲库已存在同 ID 歌曲，未覆盖。请先保留或移走现有歌曲，再重试；回收站副本仍保留。')
  // addActive 必须使用 IndexedDB add，防止检查后其他入口导入同 ID。
  await adapters.addActive(copy(entry.song))
  try { await adapters.restoreState(entry) } catch (error) {
    await adapters.rollbackActive(entry.id).catch(() => {})
    throw error
  }
  // 清理失败时保留副本，但已恢复的活跃数据依旧有效。
  try { await (adapters.removeTrash || deleteSongTrash)(entry.id) }
  catch { return { cleanupPending: true } }
  return { cleanupPending: false }
}
