import { annotationMatchesLine } from './learningIdentity.js'
import { lyricGraphemes } from './lyricSegmentation.js'
import { lyricRangeBounds } from './lyricRange.js'
import { reorderEditedLyricTimes, validLyricEnd } from './lyricTiming.js'
import { applyLineReadingDrafts } from './lyricEditing.js'
import { applySongDetailsEdit } from './songDetailsEditing.js'

export function lyricSplitBounds(lines, lineId, duration) {
  const range = lyricRangeBounds(lines, lineId, lineId, duration)
  if (!range || range.error) return null
  const end = range.last.end ?? range.end
  if (!Number.isFinite(end)) return null
  const min = Math.floor(range.start * 1000 + 1e-7) + 1
  const max = Math.ceil(end * 1000 - 1e-7) - 1
  return min <= max ? { start: range.start, end, min, max } : null
}

export function lyricSplitParts(text, offset) {
  if (!Number.isInteger(offset) || offset <= 0 || offset >= text.length) return null
  const part = (from, raw) => {
    const value = raw.trim()
    const start = from + raw.length - raw.trimStart().length
    return { start, end: start + value.length, text: value }
  }
  const parts = [part(0, text.slice(0, offset)), part(offset, text.slice(offset))]
  return parts.every(item => item.text) ? parts : null
}

export function splitLyricLine(song, lineId, { offset, firstEnd, secondStart, translations }, duration) {
  const original = song.lines.find(line => line.id === lineId)
  const bounds = lyricSplitBounds(song.lines, lineId, duration)
  const parts = original && lyricSplitParts(original.text, offset)
  if (!parts || !lyricGraphemes(original.text).some(item => item.end === offset)) {
    throw new Error('请选择有效的分句位置，上下两句都须有歌词。')
  }
  if (!bounds || !Number.isFinite(firstEnd) || !Number.isFinite(secondStart)
    || firstEnd <= bounds.start || secondStart >= bounds.end || firstEnd > secondStart) {
    throw new Error('请将两个标记放在原句时间范围内，并让上句结束不晚于下句开始。')
  }
  const newId = song.lines.reduce((highest, line) => Math.max(highest, line.id), 0) + 1
  if (!Number.isSafeInteger(newId)) throw new Error('无法为拆分后的歌词分配句子编号。')
  const excerpts = parts.map((part, index) => {
    const translation = translations?.[index]?.trim() || ''
    if (translation.length > 1000) throw new Error('每句译文最多 1000 字。')
    const sourceReadings = original.sourceReadings?.filter(hint => hint.start >= part.start && hint.end <= part.end)
      .map(hint => ({ ...hint, start: hint.start - part.start, end: hint.end - part.start }))
    const line = {
      id: index === 0 ? lineId : newId, text: part.text, translation,
      start: index === 0 ? bounds.start : secondStart, end: index === 0 ? firstEnd : bounds.end,
      ...(sourceReadings?.length ? { sourceReadings } : {}),
    }
    return { ...part, line }
  })
  const lines = song.lines.flatMap(line => line.id === lineId ? excerpts.map(part => part.line) : [line])
  return { original, excerpts, lines: reorderEditedLyricTimes(song.lines, lines) }
}

// Reindex intact tokens and their manual overrides. Only a token cut in two
// needs new dictionary readings. If the dictionary is unavailable, the normal
// annotation task can retry the affected fragment after the lyrics are saved.
export async function splitLyricReadings(songId, original, excerpts, annotation, progress, annotate) {
  if (!annotationMatchesLine(annotation, original)) return []
  let cursor = 0
  const located = annotation.tokens.map(token => {
    const start = cursor
    cursor += token.surface.length
    return { start, end: cursor, token }
  })
  const requests = []
  const candidates = excerpts.map(part => located.flatMap(({ start, end, token }) => {
    if (start >= part.end || end <= part.start) return []
    if (start >= part.start && end <= part.end) return [{ original: token }]
    const fragment = { id: requests.length, text: original.text.slice(Math.max(start, part.start), Math.min(end, part.end)) }
    requests.push(fragment)
    return [{ fragment }]
  }))
  let generated = []
  if (requests.length && annotate) {
    try { generated = await annotate(requests) } catch { /* The ordinary annotation task can retry. */ }
  }
  return candidates.flatMap((items, partIndex) => {
    const tokens = [], readings = {}, hidden = {}
    for (const item of items) {
      if (item.original) {
        const token = item.original
        const key = `${songId}:${original.id}:${token.index}`
        if (Object.hasOwn(progress.corrections || {}, key)) readings[tokens.length] = progress.corrections[key]
        if (progress.hiddenReadings?.[key]) hidden[tokens.length] = true
        tokens.push({ ...token, index: tokens.length })
      } else {
        const fragment = generated.find(result => annotationMatchesLine(result, item.fragment))
        if (!fragment) return []
        for (const token of fragment.tokens) tokens.push({ ...token, index: tokens.length })
      }
    }
    const { line } = excerpts[partIndex]
    return [{ lineId: line.id, annotation: { id: line.id, text: line.text, tokens }, readings, hidden }]
  })
}

// The pair and its provenance live in the same song record as the lyrics.
// Each half carries the split ID so unrelated lines with reused IDs cannot
// accidentally be merged. A nested split temporarily replaces that marker.
export function recordLyricSplit(song, split, annotation, progress) {
  const { displayNumber, ...original } = split.original
  const [first, second] = split.excerpts.map(part => part.line)
  const splitId = crypto.randomUUID()
  const record = {
    splitId, original, secondId: second.id,
    mastered: progress.learnedBySong?.[song.id]?.includes(original.id) || false,
    inReview: progress.reviewItems?.some(item => item.songId === song.id && item.lineId === original.id) || false,
  }
  if (annotationMatchesLine(annotation, original)) {
    const readings = {}, hidden = {}
    for (const token of annotation.tokens) {
      const key = `${song.id}:${original.id}:${token.index}`
      if (Object.hasOwn(progress.corrections || {}, key)) readings[token.index] = progress.corrections[key]
      if (progress.hiddenReadings?.[key]) hidden[token.index] = true
    }
    record.reading = { lineId: original.id, annotation, readings, hidden }
  }
  return {
    lines: split.lines.map(line => line.id === first.id || line.id === second.id ? { ...line, splitId } : line),
    lyricSplitHistory: [...(Array.isArray(song.lyricSplitHistory) ? song.lyricSplitHistory : []), record],
  }
}

export function lyricSplitRestoration(song, lineId) {
  const line = song.lines.find(item => item.id === lineId)
  if (!line?.splitId || typeof line.splitId !== 'string' || !Array.isArray(song.lyricSplitHistory)) return null
  const record = song.lyricSplitHistory.find(item => item?.splitId === line.splitId)
  const original = record?.original
  if (!Number.isSafeInteger(original?.id) || !Number.isSafeInteger(record.secondId) || original.id === record.secondId
    || (line.id !== original.id && line.id !== record.secondId)
    || typeof original.text !== 'string' || !original.text.trim() || original.text.length > 500
    || !Number.isFinite(original.start) || original.start < 0 || !validLyricEnd(original)
    || (original.translation != null && (typeof original.translation !== 'string' || original.translation.length > 1000))) return null
  const ready = [original.id, record.secondId].every(id => song.lines.some(item => item.id === id && item.splitId === record.splitId))
  return { record, ready }
}

export function restoreSplitLyric(song, lineId) {
  const restore = lyricSplitRestoration(song, lineId)
  if (!restore?.ready) throw new Error('需要两段都保留且已撤销二次分句，才能恢复原句。')
  const { record } = restore
  const lines = song.lines.filter(line => line.id !== record.secondId)
    .map(line => line.id === record.original.id ? record.original : line)
  return {
    record,
    lines: reorderEditedLyricTimes(song.lines, lines),
    lyricSplitHistory: song.lyricSplitHistory.filter(item => item?.splitId !== record.splitId),
  }
}

export function restoreSplitLyricLearning(before, after, state, record) {
  let next = applySongDetailsEdit(before, after, state)
  const { original, reading } = record
  if (reading?.lineId === original.id && annotationMatchesLine(reading.annotation, original)) {
    next = applyLineReadingDrafts(next, before.id,
      [{ ...reading, readings: reading.readings || {}, hidden: reading.hidden || {} }])
  }
  if (record.mastered === true) {
    next.progress.learnedBySong[before.id] = [...new Set([...(next.progress.learnedBySong[before.id] || []), original.id])]
  }
  if (record.inReview === true) {
    next.progress.reviewItems = [
      ...next.progress.reviewItems.filter(item => item.songId !== before.id || item.lineId !== original.id),
      { songId: before.id, lineId: original.id, text: original.text },
    ]
  }
  return next
}
