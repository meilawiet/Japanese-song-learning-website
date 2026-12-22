// Adapted for Windows from UTA Android 2.2.0 (c9979b0), per UTA-Shared/tasks/S2.md.
import { toHiragana } from 'wanakana'
const validSongLanguage = value => ['ja','ko','zh','other'].includes(value)
const KANA = /^[\p{Script=Hiragana}ー]+$/u
const clean = (value, limit = 100) => typeof value === 'string' ? value.trim().slice(0, limit) : ''
const written = value => value.normalize('NFKC').toLowerCase()
const kana = value => {
  const reading = toHiragana(written(clean(value)), { passRomaji: true })
  return KANA.test(reading) ? reading : ''
}

export function describeMasteredWord(word, language) {
  const surface = clean(word?.surface)
  if (!surface || !validSongLanguage(language)) return null
  const reading = language === 'ja' ? kana(word.reading) || kana(surface) : ''
  return { surface, reading, dictionary_form: clean(word.dictionary_form), meaning: clean(word.meaning, 260), language }
}

export const masteredWordKey = word => JSON.stringify([word.language, written(word.surface), word.reading, written(word.dictionary_form)])

export const PLAYLISTS_STORAGE_KEY = 'uta-song-playlists-v1'
export const MAX_PLAYLISTS = 50
export const MAX_PLAYLIST_NAME_LENGTH = 24
const INVISIBLE_CHARS = /[\u200B-\u200D\u2060\uFEFF]/gu
export function normalizePlaylistName(name) {
  if (typeof name !== 'string') return ''
  return name.replace(INVISIBLE_CHARS, '').trim()
}

export function playlistNameKey(name) {
  return normalizePlaylistName(name).normalize('NFKC').toLowerCase()
}

export function validatePlaylistName(playlists, rawName, excludeId = '') {
  const name = normalizePlaylistName(rawName)
  if (!name) return { ok: false, name: '', error: '请输入歌单名称。' }
  if (Array.from(name).length > MAX_PLAYLIST_NAME_LENGTH) {
    return { ok: false, name, error: `歌单名称最多 ${MAX_PLAYLIST_NAME_LENGTH} 个字。` }
  }
  const key = playlistNameKey(name)
  const duplicated = (Array.isArray(playlists) ? playlists : []).some(
    playlist => playlist.id !== excludeId && playlistNameKey(playlist.name) === key
  )
  if (duplicated) return { ok: false, name, error: '已有同名歌单，请换一个名称。' }
  return { ok: true, name, error: '' }
}


