import { validLyricEnd } from './lyricTiming.js'
import { PLAYBACK_RATES, LEGACY_FAST_RATES, normalizePlaybackRate } from './playbackRate.js'
import { DESKTOP_THEME_IDS } from './desktopThemes.js'
import { DESKTOP_FONT_IDS } from './desktopFonts.js'
import { validRangePracticeSettings } from './rangePractice.js'
import { validSingleLineRepeatCount } from './singleLinePlayback.js'

const SIGNATURE = 'UTA-LEARNING-BACKUP\n'
const VERSION = 1
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const signatureBytes = encoder.encode(SIGNATURE)

export const BACKUP_STORAGE_KEYS = {
  progress: 'uta-pronunciation-progress-v2',
  annotations: 'uta-auto-annotations-v5',
  aiReviews: 'uta-ai-reviews-v1',
  sentenceExplanations: 'uta-sentence-explanations-v1',
  artworkOverrides: 'uta-artwork-overrides-v1',
}

// 用户上传的封面已在本地压缩；备份只接收受控 JPEG data URL 或普通图片链接。
function validArtworkUrl(value) {
  return typeof value === 'string' && (value.length <= 500_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/u.test(value)
    || value.length <= 2048 && /^https?:\/\//iu.test(value))
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validSongSettings(settings) {
  if (!isRecord(settings)) return false
  return Object.values(settings).every(value => isRecord(value)
    && (value.language == null || ['zh', 'ja', 'ko', 'other'].includes(value.language))
    && (value.readingStyle == null || ['none', 'hiragana', 'romaji', 'both'].includes(value.readingStyle))
    && (value.romajiPosition == null || ['above', 'below'].includes(value.romajiPosition))
    && ['showTranslation', 'showSourceReadings', 'showManualReadings'].every(key => value[key] == null || typeof value[key] === 'boolean')
    && (value.timeOverrides == null || isRecord(value.timeOverrides)
      && Object.entries(value.timeOverrides).every(([id, override]) => /^\d+$/.test(id) && Number.isSafeInteger(Number(id))
        && isRecord(override) && typeof override.text === 'string' && override.text.length <= 1000
        && Number.isFinite(override.baseStart) && override.baseStart >= 0
        && Number.isFinite(override.start) && override.start >= 0)))
}

export function checkState(manifest) {
  if (!isRecord(manifest.progress) || !isRecord(manifest.annotations)
    || !isRecord(manifest.aiReviews) || !isRecord(manifest.sentenceExplanations)) {
    throw new Error('备份中的学习数据格式不正确。')
  }
  const progress = manifest.progress
  if (progress.songSettings != null && !validSongSettings(progress.songSettings)) throw new Error('备份中的歌曲语言或显示设置格式不正确。')
  if (manifest.artworkOverrides != null && (!isRecord(manifest.artworkOverrides)
    || Object.values(manifest.artworkOverrides).some((item) => !isRecord(item)
      || (item.artworkUrl && !validArtworkUrl(item.artworkUrl))))) {
    throw new Error('备份中的封面选择格式不正确。')
  }
  if (!isRecord(progress.learnedBySong) || !Array.isArray(progress.reviewItems)
    || !Array.isArray(progress.favoriteSongIds) || !isRecord(progress.corrections)
    || !isRecord(progress.meaningOverrides)) {
    throw new Error('备份中的学习进度格式不正确。')
  }
  if (Object.values(progress.learnedBySong).some((ids) => !Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id)))
    || progress.reviewItems.some((item) => !isRecord(item) || typeof item.songId !== 'string' || !Number.isSafeInteger(item.lineId))
    || progress.favoriteSongIds.some((id) => typeof id !== 'string')
    || Object.values(progress.corrections).some((reading) => typeof reading !== 'string')
    || Object.values(progress.meaningOverrides).some((meaning) => typeof meaning !== 'string')
    // 项目歌曲的单句人工修改与其他学习记录一起备份。
    || (progress.lyricEditsBySong != null && (!isRecord(progress.lyricEditsBySong)
      || Object.values(progress.lyricEditsBySong).some((lines) => !isRecord(lines)
        || Object.entries(lines).some(([id, edit]) => !/^\d+$/.test(id) || !(typeof edit === 'string' && edit.trim() && edit.length <= 500
          || isRecord(edit) && typeof edit.text === 'string' && edit.text.trim() && edit.text.length <= 500
          && typeof edit.translation === 'string' && edit.translation.length <= 5000
          && (edit.start == null || Number.isFinite(edit.start) && edit.start >= 0) && validLyricEnd(edit))))))
    || (progress.playbackRate != null && ![...PLAYBACK_RATES, ...LEGACY_FAST_RATES].includes(progress.playbackRate))
    || (progress.rangePracticeSettings != null && !validRangePracticeSettings(progress.rangePracticeSettings))
    || (progress.singleLineRepeatCount != null && !validSingleLineRepeatCount(progress.singleLineRepeatCount))
    || (progress.readingStyle != null && !['none', 'hiragana', 'romaji', 'both'].includes(progress.readingStyle))
    || (progress.hiddenReadings != null && (!isRecord(progress.hiddenReadings)
      || Object.entries(progress.hiddenReadings).some(([key, value]) => !/^.+:\d+:\d+$/.test(key) || value !== true)))
    || (progress.lyricFontSize != null && (!Number.isInteger(progress.lyricFontSize) || progress.lyricFontSize < 14 || progress.lyricFontSize > 40))
    || (progress.desktopTheme != null && !DESKTOP_THEME_IDS.includes(progress.desktopTheme))
    || (progress.desktopFont != null && !DESKTOP_FONT_IDS.includes(progress.desktopFont))
    || (progress.readingFontSize != null && (!Number.isInteger(progress.readingFontSize) || progress.readingFontSize < 8 || progress.readingFontSize > 24))
    || (progress.lineReadingFontSize != null && (!Number.isInteger(progress.lineReadingFontSize) || progress.lineReadingFontSize < 8 || progress.lineReadingFontSize > 24))
    || (progress.translationFontSize != null && (!Number.isInteger(progress.translationFontSize) || progress.translationFontSize < 10 || progress.translationFontSize > 24))
    || (progress.lyricSnapshots != null && (!isRecord(progress.lyricSnapshots)
      || Object.values(progress.lyricSnapshots).some((snapshot) => !isRecord(snapshot) || !Array.isArray(snapshot.lines)
        || snapshot.lines.some((line) => !isRecord(line) || !Number.isSafeInteger(line.id) || typeof line.text !== 'string'))))
    || Object.values(manifest.annotations).some((lines) => !Array.isArray(lines)
      || lines.some((line) => !isRecord(line) || !Number.isSafeInteger(line.id) || !Array.isArray(line.tokens)
        || line.tokens.some((token) => !isRecord(token) || !Number.isSafeInteger(token.index)
          || typeof token.surface !== 'string' || typeof token.reading !== 'string'
          || ['display_surface', 'source_reading', 'source_pronunciation', 'manual_group_reading', 'manual_reading_mode'].some(key => token[key] != null && typeof token[key] !== 'string'))))
    || Object.values(manifest.sentenceExplanations).some((songEntries) => !isRecord(songEntries)
      || Object.values(songEntries).some((entry) => !isRecord(entry) || typeof entry.text !== 'string'
        || !isRecord(entry.explanation) || typeof entry.explanation.meaning !== 'string'
        || !Array.isArray(entry.explanation.grammar)
        || entry.explanation.grammar.some((point) => typeof point !== 'string')
        || !Array.isArray(entry.explanation.vocabulary)
        || entry.explanation.vocabulary.some((item) => !isRecord(item)
          || typeof item.surface !== 'string' || typeof item.meaning !== 'string')))
    || Object.values(manifest.aiReviews).some((review) => !isRecord(review) || !Array.isArray(review.suggestions)
      || review.suggestions.some((item) => !isRecord(item) || !Number.isSafeInteger(item.line_id)
        || !Number.isSafeInteger(item.token_index) || typeof item.surface !== 'string'
        || typeof item.original_reading !== 'string' || typeof item.suggested_reading !== 'string'
        || typeof item.confidence !== 'number' || typeof item.reason !== 'string'
        || (item.skipped != null && typeof item.skipped !== 'boolean'))
      || (review.segmentation_suggestions != null && (!Array.isArray(review.segmentation_suggestions)
        || review.segmentation_suggestions.some((item) => !isRecord(item)
          || !Number.isSafeInteger(item.line_id) || !Number.isSafeInteger(item.start_token_index)
          || !Number.isSafeInteger(item.end_token_index) || !Array.isArray(item.original_segments)
          || !Array.isArray(item.suggested_segments) || item.original_segments.length > 8
          || item.suggested_segments.length > 8
          || [...item.original_segments, ...item.suggested_segments].some(part => typeof part !== 'string' || !part || part.length > 100)
          || item.original_segments.join('') !== item.suggested_segments.join('')
          || typeof item.confidence !== 'number' || typeof item.reason !== 'string'
          || (item.skipped != null && typeof item.skipped !== 'boolean')))))) {
    throw new Error('备份中的学习记录格式不正确。')
  }
  if (progress.playbackRate != null) progress.playbackRate = normalizePlaybackRate(progress.playbackRate)
}

export function checkSong(song, nullableAudio = false) {
  const noAudio = nullableAudio && song?.audio === null && (song.lyricsOnly === true || song.cloudPending === true)
  if (!isRecord(song) || typeof song.id !== 'string' || !song.id.startsWith('local-')
    || typeof song.title !== 'string' || !song.title.trim()
    || typeof song.artist !== 'string' || !Array.isArray(song.lines) || !song.lines.length
    || !noAudio && (!isRecord(song.audio) || typeof song.audio.name !== 'string'
    || typeof song.audio.type !== 'string' || !Number.isSafeInteger(song.audio.size)
    || song.audio.size <= 0 || !Number.isSafeInteger(song.audio.offset) || song.audio.offset < 0)) {
    throw new Error('备份中有无效的歌曲或音频资料。')
  }
  if (song.lines.length > 2000 || song.lines.some((line) => !isRecord(line)
    || !Number.isSafeInteger(line.id) || typeof line.text !== 'string' || !line.text.trim() || line.text.length > 500
    || !(line.start === null || Number.isFinite(line.start) && line.start >= 0) || !validLyricEnd(line) || typeof line.translation !== 'string' || line.translation.length > 1000
    || (line.romaji != null && (typeof line.romaji !== 'string' || line.romaji.length > 1000))
    || (line.sourceReadings != null && (!Array.isArray(line.sourceReadings) || line.sourceReadings.length > 250
      || line.sourceReadings.some(hint => !isRecord(hint) || !Number.isSafeInteger(hint.start) || !Number.isSafeInteger(hint.end)
        || hint.start < 0 || hint.end > line.text.length || hint.end <= hint.start || typeof hint.reading !== 'string' || hint.reading.length > 100))))
    || new Set(song.lines.map((line) => line.id)).size !== song.lines.length) {
    throw new Error('备份中的歌词格式不正确。')
  }
  if (noAudio && song.cloudPending) {
    const ref = song.cloudAudio
    if (song.lyricsOnly || !ref || !/^[a-f0-9]{64}$/.test(ref.sha256) || ref.name !== `_uta-audio-${ref.sha256}.bin`
      || !Number.isSafeInteger(ref.size) || ref.size <= 0 || ref.size > 500 * 1024 * 1024
      || typeof ref.type !== 'string' || typeof ref.origin !== 'string') throw new Error('待下载音频引用无效。')
  }
  for (const field of ['artworkUrl', 'artworkSourceUrl']) {
    if (song[field] && (field === 'artworkUrl' ? !validArtworkUrl(song[field])
      : typeof song[field] !== 'string' || !/^https?:\/\//iu.test(song[field]))) {
      throw new Error('备份中的封面链接格式不正确。')
    }
  }
}

export function createLearningBackup(songs, state) {
  const audioParts = []
  let offset = 0
  const songEntries = songs.map(({ audioBlob, desktopCloudImportId, desktopCloudUploadPending, ...song }) => {
    if (!(audioBlob instanceof Blob) || !audioBlob.size) {
      if (song.lyricsOnly === true || song.cloudPending === true) return { ...song, audio: null }
      throw new Error(`《${song.title || '未命名歌曲'}》缺少音频，无法完整备份。`)
    }
    const audio = { name: song.audioName || 'audio', type: audioBlob.type || '', size: audioBlob.size, offset }
    offset += audioBlob.size
    audioParts.push(audioBlob)
    return { ...song, audio }
  })
  const manifest = {
    // Local v2 supports lyric-only / pending audio records. Ordinary v1 stays byte-compatible.
    version: songEntries.some(song => song.audio === null || song.lines.some(line => line.start === null)) ? 2 : VERSION,
    createdAt: new Date().toISOString(),
    progress: { ...state.progress },
    annotations: state.annotations,
    aiReviews: state.aiReviews,
    sentenceExplanations: state.sentenceExplanations || {},
    artworkOverrides: state.artworkOverrides || {},
    songs: songEntries,
  }
  checkState(manifest)
  songEntries.forEach(song => checkSong(song, manifest.version === 2))
  const metadata = encoder.encode(JSON.stringify(manifest))
  if (metadata.byteLength > MAX_MANIFEST_BYTES) throw new Error('备份资料过大，无法生成文件。')
  const length = new Uint8Array(4)
  new DataView(length.buffer).setUint32(0, metadata.byteLength, true)
  return new Blob([signatureBytes, length, metadata, ...audioParts], { type: 'application/octet-stream' })
}

export async function inspectLearningBackup(file) {
  if (!(file instanceof Blob)) throw new Error('请选择 UTA 备份文件。')
  const prefixSize = signatureBytes.byteLength + 4
  if (file.size < prefixSize) throw new Error('文件不是有效的 UTA 备份。')
  const prefix = new Uint8Array(await file.slice(0, prefixSize).arrayBuffer())
  if (!signatureBytes.every((byte, index) => byte === prefix[index])) throw new Error('文件不是有效的 UTA 备份。')
  const metadataLength = new DataView(prefix.buffer).getUint32(signatureBytes.byteLength, true)
  if (!metadataLength || metadataLength > MAX_MANIFEST_BYTES || prefixSize + metadataLength > file.size) {
    throw new Error('备份资料长度不正确，文件可能已损坏。')
  }
  let manifest
  try {
    manifest = JSON.parse(decoder.decode(await file.slice(prefixSize, prefixSize + metadataLength).arrayBuffer()))
  } catch {
    throw new Error('无法读取备份资料，文件可能已损坏。')
  }
  if (!isRecord(manifest) || ![VERSION, 2].includes(manifest.version) || !Array.isArray(manifest.songs)
    || typeof manifest.createdAt !== 'string' || Number.isNaN(Date.parse(manifest.createdAt))) {
    throw new Error('不支持此备份版本。')
  }
  // Backups created before whole-line explanations were added remain restorable.
  if (!Object.hasOwn(manifest, 'sentenceExplanations')) manifest.sentenceExplanations = {}
  if (!Object.hasOwn(manifest, 'artworkOverrides')) manifest.artworkOverrides = {}
  checkState(manifest)
  if (manifest.songs.length > 1000) throw new Error('备份中的歌曲数量超出限制。')
  const ids = new Set()
  let audioBytes = 0
  for (const song of manifest.songs) {
    checkSong(song, manifest.version === 2)
    if (ids.has(song.id) || song.audio && song.audio.offset !== audioBytes) throw new Error('备份中的歌曲或音频顺序不正确。')
    ids.add(song.id)
    audioBytes += song.audio?.size || 0
  }
  const audioStart = prefixSize + metadataLength
  if (audioStart + audioBytes !== file.size) throw new Error('备份音频不完整，文件可能已损坏。')
  return { file, manifest, audioStart, audioBytes }
}

export function songsFromLearningBackup(inspection) {
  const { file, manifest, audioStart } = inspection
  return manifest.songs.map(({ audio, ...song }) => ({
    ...song,
    isLocal: true,
    audioName: audio?.name || song.audioName || '',
    audioBlob: audio ? file.slice(audioStart + audio.offset, audioStart + audio.offset + audio.size, audio.type) : null,
  }))
}
