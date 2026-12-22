import test from 'node:test'
import assert from 'node:assert/strict'
import { lyricSplitBounds, lyricSplitRestoration, recordLyricSplit, restoreSplitLyric, restoreSplitLyricLearning, splitLyricLine, splitLyricReadings } from '../src/lib/lyricSplit.js'
import { applyLineReadingDrafts } from '../src/lib/lyricEditing.js'
import { applySongDetailsEdit } from '../src/lib/songDetailsEditing.js'

const song = { id: 'split-song', isLocal: true, lines: [
  { id: 10, text: '私 は帰る', start: 2, end: 6, translation: '我要回家', sourceReadings: [{ start: 3, end: 5, reading: 'かえる' }] },
  { id: 99, text: 'また明日', start: 7 },
] }
const draft = { offset: 2, firstEnd: 3.45, secondStart: 4.20, translations: ['我', '回家'] }

test('split keeps outer timestamps and stable IDs and shifts imported kana offsets', () => {
  const result = splitLyricLine(song, 10, draft, 12)
  assert.deepEqual(result.lines, [
    { id: 10, text: '私', translation: '我', start: 2, end: 3.45 },
    { id: 100, text: 'は帰る', translation: '回家', start: 4.20, end: 6, sourceReadings: [{ start: 1, end: 3, reading: 'かえる' }] },
    song.lines[1],
  ])
  const touching = splitLyricLine(song, 10, { ...draft, secondStart: draft.firstEnd }, 12)
  assert.equal(touching.lines[0].end, touching.lines[1].start)
})

test('untimed, overlapping, empty and broken grapheme splits are rejected', () => {
  assert.throws(() => splitLyricLine(song, 10, { ...draft, firstEnd: 4.4 }, 12), /原句时间/)
  assert.throws(() => splitLyricLine(song, 10, { ...draft, firstEnd: 2 }, 12), /原句时间/)
  assert.throws(() => splitLyricLine(song, 10, { ...draft, secondStart: 6 }, 12), /原句时间/)
  assert.throws(() => splitLyricLine(song, 10, { ...draft, offset: 0 }, 12), /分句位置/)
  const emojiSong = { ...song, lines: [{ ...song.lines[0], text: '🌙帰る' }, song.lines[1]] }
  assert.throws(() => splitLyricLine(emojiSong, 10, { ...draft, offset: 1 }, 12), /分句位置/)
  const untimed = { ...song, lines: [{ ...song.lines[0], start: null, end: null }, song.lines[1]] }
  assert.throws(() => splitLyricLine(untimed, 10, draft, 12), /原句时间/)
})

test('missing outer ends fall back to the next lyric or to audio duration', () => {
  const first = { ...song.lines[0], end: undefined }
  assert.equal(lyricSplitBounds([first, song.lines[1]], 10, 12).end, 7)
  assert.equal(lyricSplitBounds([first], 10, 12).end, 12)
  assert.equal(lyricSplitBounds([first], 10, null), null)
  assert.equal(lyricSplitBounds(song.lines, 10, 5).end, 6)
})

test('intact manual readings and unrelated mastery survive and broken tokens are annotated', async () => {
  const a = { id: 10, text: song.lines[0].text, tokens: [
    { index: 0, surface: '私', reading: 'わたし' }, { index: 1, surface: ' ', is_symbol: true },
    { index: 2, surface: 'は', reading: 'は' }, { index: 3, surface: '帰る', reading: 'かえる' },
  ] }
  const b = { id: 99, text: 'また明日', tokens: [{ index: 0, surface: 'また明日', reading: 'またあした' }] }
  const state = { progress: {
    corrections: { 'split-song:10:0': 'わたくし', 'split-song:10:3': 'かえーる', 'split-song:99:0': 'またあす' },
    hiddenReadings: { 'split-song:10:3': true },
    learnedBySong: { 'split-song': [10, 99] }, reviewItems: [{ songId: 'another-song', lineId: 41 }],
  }, annotations: { 'split-song': [a, b] }, sentenceExplanations: {}, aiReviews: {} }
  const split = splitLyricLine(song, 10, draft, 12)
  const drafts = await splitLyricReadings(song.id, split.original, split.excerpts, a, state.progress,
    () => { assert.fail('A split between tokens should not request regeneration') })
  const next = applyLineReadingDrafts(applySongDetailsEdit(song, { ...song, lines: split.lines }, state), song.id, drafts)
  assert.deepEqual(next.progress.learnedBySong[song.id], [99])
  assert.deepEqual(next.progress.corrections, {
    'split-song:10:0': 'わたくし', 'split-song:100:1': 'かえーる', 'split-song:99:0': 'またあす',
  })
  assert.deepEqual(next.progress.hiddenReadings, { 'split-song:100:1': true })
  const acrossWord = splitLyricLine(song, 10, { ...draft, offset: 4 }, 12)
  const generated = await splitLyricReadings(song.id, acrossWord.original, acrossWord.excerpts, a, state.progress, async requests => {
    assert.deepEqual(requests, [{ id: 0, text: '帰' }, { id: 1, text: 'る' }])
    return requests.map(item => ({ ...item, tokens: [{ index: 0, surface: item.text, reading: item.text === '帰' ? 'かえ' : 'る' }] }))
  })
  assert.equal(generated[0].readings[0], 'わたくし')
  assert.equal(generated[1].annotation.tokens[0].reading, 'る')
})

test('either half restores the exact original after serialization and preserves other edits', () => {
  const [original, neighbor] = song.lines
  const annotation = { id: 10, text: original.text, tokens: [{ index: 4, surface: original.text, reading: 'わたしはかえる' }] }
  const before = {
    annotations: { [song.id]: [annotation] }, aiReviews: {}, sentenceExplanations: {},
    progress: { learnedBySong: { [song.id]: [10, 99] }, corrections: { 'split-song:10:4': 'わたくしはかえる' },
      hiddenReadings: { 'split-song:10:4': true } },
  }
  const split = splitLyricLine(song, 10, draft, 12)
  const persisted = JSON.parse(JSON.stringify({ ...song, ...recordLyricSplit(song, split, annotation, before.progress) }))
  assert.ok(lyricSplitRestoration(persisted, 10).ready)
  assert.ok(lyricSplitRestoration(persisted, 100).ready)
  persisted.lines[2].translation = '之后修改的相邻句'
  const editingState = applySongDetailsEdit(song, persisted, before)
  const restored = restoreSplitLyric(persisted, 100)
  assert.deepEqual(restored.lines[0], original)
  assert.deepEqual(restored.lines[1], { ...neighbor, translation: '之后修改的相邻句' })
  assert.deepEqual(restored.lyricSplitHistory, [])
  const next = restoreSplitLyricLearning(persisted, { ...persisted, ...restored }, editingState, restored.record)
  assert.equal(next.progress.corrections['split-song:10:4'], 'わたくしはかえる')
  assert.equal(next.progress.hiddenReadings['split-song:10:4'], true)
  assert.deepEqual([...next.progress.learnedBySong[song.id]].sort((a,b)=>a-b), [10, 99])
})

test('nested splits restore one step at a time and cannot merge a reused line ID', () => {
  const first = recordLyricSplit(song, splitLyricLine(song, 10, draft, 12), null, {})
  const mid = { ...song, ...first }
  const nested = splitLyricLine(mid, 100, { offset:1, firstEnd:5.1, secondStart:5.2, translations: ['', ''] }, 12)
  const end = { ...mid, ...recordLyricSplit(mid, nested, null, {}) }
  assert.equal(lyricSplitRestoration(end, 10).ready, false)
  assert.throws(() => restoreSplitLyric(end, 10), /二次分句/)
  const nestedUndone = restoreSplitLyric(end, 101)
  const stillSplit = { ...end, lines: nestedUndone.lines, lyricSplitHistory: nestedUndone.lyricSplitHistory }
  assert.equal(lyricSplitRestoration(stillSplit, 100).ready, true)
  assert.deepEqual(restoreSplitLyric(stillSplit, 10).lines, song.lines)
  stillSplit.lines = stillSplit.lines.map(line => line.id === 100 ? { id: 100, text: '另一句', start: 4.5 } : line)
  assert.equal(lyricSplitRestoration(stillSplit, 100), null)
  assert.throws(() => restoreSplitLyric(stillSplit, 10), /二次分句/)
  assert.equal(lyricSplitRestoration(song, 10), null)
})
