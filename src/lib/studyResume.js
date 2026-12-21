import { countLearnedLines } from './songLibrary.js'

// 逐曲位置只留在本机，既不扩展学习备份，也不写入回收站快照。
export const STUDY_RESUME_KEY = 'uta-study-resume-v1'
const validRate = value => [0.25, 0.5, 0.75, 1].includes(value) ? value : 1
const validIndex = value => Number.isSafeInteger(value) && value >= 0
const validId = value => validIndex(value) || (typeof value === 'string' && value.trim().length > 0)

function readMap(storage) {
  const raw = storage.getItem(STUDY_RESUME_KEY)
  if (!raw) return {}
  try {
    const map = JSON.parse(raw)
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {}
  } catch { return {} }
}

// 存储不可用或单条记录损坏时仍可正常进歌，行号从 1 开始，索引从 0 开始。
export function readStudyResume(songId, storage) {
  try {
    const map = readMap(storage ?? globalThis.localStorage)
    const item = Object.prototype.hasOwnProperty.call(map, songId) && map[songId]
    if (!item || !validIndex(item.updatedAt) || !validId(item.lineId)) return null
    const lineIndex = validIndex(item.lineIndex) ? item.lineIndex
      : validIndex(item.lineNumber) && item.lineNumber > 0 ? item.lineNumber - 1 : 0
    return {
      lineId: item.lineId, lineIndex, lineNumber: lineIndex + 1,
      mode: item.mode === 'sing' ? 'sing' : 'sentence',
      playbackRate: validRate(item.playbackRate), updatedAt: item.updatedAt,
    }
  } catch { return null }
}

// 只保存当前歌词中的有效行，避免换歌时把上一首的行号写入下一首。
export function saveStudyResume(song, { lineId, mode, playbackRate }, storage) {
  const lineIndex = song.lines.findIndex(line => line.id === lineId)
  if (!validId(song.id) || !validId(lineId) || lineIndex < 0) return false
  try {
    const target = storage ?? globalThis.localStorage
    const item = {
      lineId, lineIndex, lineNumber: lineIndex + 1,
      mode: mode === 'sing' ? 'sing' : 'sentence',
      playbackRate: validRate(playbackRate), updatedAt: Date.now(),
    }
    target.setItem(STUDY_RESUME_KEY, JSON.stringify({ ...readMap(target), [song.id]: item }))
    return true
  } catch { return false }
}

// 移入回收站成功后即忘记位置，防止将来同编号重导时继承旧位置。
export function forgetStudyResume(songId, storage) {
  try {
    const target = storage ?? globalThis.localStorage
    const map = readMap(target)
    if (Object.prototype.hasOwnProperty.call(map, songId)) {
      delete map[songId]
      target.setItem(STUDY_RESUME_KEY, JSON.stringify(map))
    }
    return true
  } catch { return false }
}

// 优先按稳定标识定位。删句后限制到当前边界，重来只重置位置，保留模式和倍速。
export function resolveStudyResume(song, record, fromStart = false) {
  const lines = song?.lines ?? []
  const matched = record && !fromStart ? lines.findIndex(line => line.id === record.lineId) : -1
  const fallback = validIndex(record?.lineIndex) ? record.lineIndex
    : validIndex(record?.lineNumber) && record.lineNumber > 0 ? record.lineNumber - 1 : 0
  const lineIndex = !lines.length ? -1 : fromStart ? 0 : matched >= 0 ? matched : Math.min(fallback, lines.length - 1)
  const line = lines[lineIndex]
  return {
    lineId: line?.id ?? null, lineIndex, lineNumber: lineIndex + 1,
    mode: record?.mode === 'sing' ? 'sing' : 'sentence',
    playbackRate: validRate(record?.playbackRate), playing: false,
    // 首句保留前奏，缺少时间戳时只定位文字。
    time: lineIndex > 0 && Number.isFinite(line.start) ? Math.max(0, line.start) : 0,
  }
}

// 卡片与播放器共用定位规则，掌握进度只统计当前歌词中不重复的有效行。
export function studyResumeSummary(song, learnedBySong, record) {
  const total = song?.lines?.length ?? 0
  const learned = countLearnedLines(song, learnedBySong)
  const { lineNumber } = resolveStudyResume(song, record)
  const hasHistory = Boolean(record && total)
  return {
    hasHistory, learned, percent: total ? Math.round(learned * 100 / total) : 0,
    position: !total ? '暂无歌词' : hasHistory ? `上次学到第 ${lineNumber} / ${total} 句` : `共 ${total} 句 · 从第 1 句开始`,
  }
}
