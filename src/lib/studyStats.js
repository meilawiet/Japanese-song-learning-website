import { countLearnedLines } from './songLibrary.js'

export const STUDY_STATS_KEY = 'uta-study-stats-v1'
export const STUDY_STATS_EVENT = 'uta:study-stats'
export const MAX_STUDY_HEARTBEAT_MS = 60 * 1000
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

// 云端统计严格校验，不能像本机容错读取那样把损坏值归零后覆盖。
export function isValidCloudStudyStats(stats) {
  return stats !== null && typeof stats === 'object' && !Array.isArray(stats)
    && stats.version === 1 && Number.isSafeInteger(stats.totalMs) && stats.totalMs >= 0
    && Array.isArray(stats.days) && stats.days.length <= 20000
    && stats.days.every(day => typeof day === 'string' && DATE_KEY_PATTERN.test(day))
}

// 使用本机日历日期去重累计学习天数，避免跨时区 UTC 偏移导致同一天重复或漏计。
export function localDateKey(timestamp = Date.now()) {
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return ''
  const year = String(date.getFullYear())
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function normalizeDays(days) {
  if (!Array.isArray(days)) return []
  const unique = new Set()
  for (const item of days) {
    if (typeof item === 'string' && DATE_KEY_PATTERN.test(item)) unique.add(item)
  }
  return [...unique].sort()
}

export function normalizeStudyStats(raw) {
  const totalMs = typeof raw?.totalMs === 'number' && Number.isFinite(raw.totalMs) && raw.totalMs > 0
    ? Math.floor(raw.totalMs)
    : 0
  return {
    version: 1,
    totalMs,
    days: normalizeDays(raw?.days),
  }
}

export function readStudyStats(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(STUDY_STATS_KEY)
    if (!raw) return { version: 1, totalMs: 0, days: [] }
    return normalizeStudyStats(JSON.parse(raw))
  } catch {
    return { version: 1, totalMs: 0, days: [] }
  }
}

export function saveStudyStats(stats, storage = globalThis.localStorage) {
  const normalized = normalizeStudyStats(stats)
  try {
    storage?.setItem?.(STUDY_STATS_KEY, JSON.stringify(normalized))
    globalThis.window?.dispatchEvent?.(new Event(STUDY_STATS_EVENT))
  } catch {
    // 本机存储不可用时不阻断学习。
  }
  return normalized
}

export function recordStudyDay({ now = Date.now(), storage = globalThis.localStorage } = {}) {
  const current = readStudyStats(storage)
  const key = localDateKey(now)
  if (!key || current.days.includes(key)) return current
  return saveStudyStats({ ...current, days: [...current.days, key] }, storage)
}

export function recordStudyDuration(deltaMs, { now = Date.now(), storage = globalThis.localStorage } = {}) {
  const bounded = typeof deltaMs === 'number' && Number.isFinite(deltaMs)
    ? Math.min(MAX_STUDY_HEARTBEAT_MS, Math.max(0, Math.floor(deltaMs)))
    : 0
  if (bounded <= 0) return readStudyStats(storage)
  const current = readStudyStats(storage)
  const key = localDateKey(now)
  const days = key && !current.days.includes(key) ? [...current.days, key] : current.days
  return saveStudyStats({ ...current, totalMs: current.totalMs + bounded, days }, storage)
}

export function formatStudyHours(totalMs) {
  const ms = typeof totalMs === 'number' && Number.isFinite(totalMs) && totalMs > 0 ? totalMs : 0
  return `${(ms / 3600000).toFixed(1)} 小时`
}

export function formatStudyDays(days) {
  const count = Array.isArray(days) ? normalizeDays(days).length : (Number.isFinite(days) && days > 0 ? Math.floor(days) : 0)
  return `${count} 天`
}

// 只有这首歌的全部句子都掌握了（且至少有 1 句歌词），才算掌握这首歌。
export function countMasteredSongs(songs = [], learnedBySong = {}) {
  if (!Array.isArray(songs)) return 0
  let count = 0
  for (const song of songs) {
    const total = Array.isArray(song?.lines) ? song.lines.length : 0
    if (total > 0 && countLearnedLines(song, learnedBySong) === total) count += 1
  }
  return count
}

// 标记整首歌全部歌词为已掌握，返回新映射及变更前快照（便于一键撤销）。
export function markSongAllLearned(learnedBySong = {}, song) {
  const lines = Array.isArray(song?.lines) ? song.lines : []
  if (!song?.id || !lines.length) return { changed: false, next: learnedBySong, previousIds: [] }
  const allIds = [...new Set(lines.map(line => line.id))]
  const previousIds = Array.isArray(learnedBySong?.[song.id]) ? [...learnedBySong[song.id]] : []
  const validPrev = new Set(previousIds.filter(id => allIds.includes(id)))
  if (validPrev.size === allIds.length) return { changed: false, next: learnedBySong, previousIds }
  return {
    changed: true,
    next: { ...learnedBySong, [song.id]: allIds },
    previousIds,
  }
}
