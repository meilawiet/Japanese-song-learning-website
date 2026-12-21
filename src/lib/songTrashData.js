import { BACKUP_STORAGE_KEYS } from './learningBackup.js'
import { PLAYLISTS_STORAGE_KEY } from './songLibrary.js'
import { listLyricChats, saveLyricChat, deleteLyricChat } from './lyricChatStore.js'
import { listReviewRecords, saveReviewRecord, deleteReviewRecord } from './lyricReviewHistory.js'
import { removeSongState, restoreSongState, restoreTrashPlaylists } from './songTrash.js'

// 对话按 songId 关联，复核历史独立存储；全部随歌曲移出，防止云 extras 带出回收站内容。
export async function collectTrashExtras(id, artwork) {
  return { chats: (await listLyricChats()).filter(item => item.songId === id), reviews: await listReviewRecords(id),
    artwork: Object.hasOwn(artwork, id) ? artwork[id] : null }
}
export async function applyTrashState(entry, restore, state, playlists, artwork, storage = localStorage) {
  const next = restore ? restoreSongState(state, entry.state, entry.id) : removeSongState(state, entry.id)
  const nextPlaylists = restore ? restoreTrashPlaylists(playlists, entry) : playlists.map(p => ({ ...p, songIds: p.songIds.filter(id => id !== entry.id) }))
  const nextArtwork = { ...artwork }
  delete nextArtwork[entry.id]
  if (restore && entry.extras.artwork != null) nextArtwork[entry.id] = entry.extras.artwork
  const writes = { [PLAYLISTS_STORAGE_KEY]: nextPlaylists, [BACKUP_STORAGE_KEYS.artworkOverrides]: nextArtwork }
  for (const field of ['progress', 'annotations', 'aiReviews', 'sentenceExplanations']) writes[BACKUP_STORAGE_KEYS[field]] = next[field] || {}
  const before = Object.fromEntries(Object.keys(writes).map(key => [key, storage.getItem(key)]))
  const oldChats = (await listLyricChats()).filter(item => item.songId === entry.id)
  const oldReviews = await listReviewRecords(entry.id)
  try {
    for (const [key, value] of Object.entries(writes)) storage.setItem(key, JSON.stringify(value))
    if (restore) {
      for (const chat of entry.extras.chats || []) await saveLyricChat(chat)
      for (const review of entry.extras.reviews || []) await saveReviewRecord(review)
    } else {
      for (const chat of oldChats) await deleteLyricChat(chat.id)
      for (const review of oldReviews) await deleteReviewRecord(review.id)
    }
  } catch (error) {
    // 任一写入失败逐项回滚；安全副本仍在回收站，避免部分恢复后误删副本。
    for (const [key, value] of Object.entries(before)) {
      try { if (value == null) storage.removeItem(key); else storage.setItem(key, value) } catch { /* 存储持续失败时保留回收站副本。 */ }
    }
    for (const chat of entry.extras.chats || []) {
      try { const old = oldChats.find(item => item.id === chat.id); if (old) await saveLyricChat(old); else await deleteLyricChat(chat.id) } catch { /* 安全副本保留。 */ }
    }
    for (const review of entry.extras.reviews || []) {
      try { const old = oldReviews.find(item => item.id === review.id); if (old) await saveReviewRecord(old); else await deleteReviewRecord(review.id) } catch { /* 安全副本保留。 */ }
    }
    throw error
  }
  return { state: next, playlists: nextPlaylists, artwork: nextArtwork }
}
