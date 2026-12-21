import test from 'node:test'
import assert from 'node:assert/strict'
import {
  STUDY_STATS_KEY,
  MAX_STUDY_HEARTBEAT_MS,
  localDateKey,
  readStudyStats,
  recordStudyDay,
  recordStudyDuration,
  formatStudyHours,
  formatStudyDays,
  countMasteredSongs,
  markSongAllLearned,
} from '../src/lib/studyStats.js'

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
  }
}

test('累计学习时长精确到一位小时，单次心跳封顶防休眠膨胀', () => {
  const storage = createMemoryStorage()
  const day1 = new Date(2026, 11, 21, 10, 0, 0).getTime()
  const day2 = new Date(2026, 11, 22, 11, 30, 0).getTime()

  assert.equal(formatStudyHours(0), '0.0 小时')
  assert.equal(formatStudyDays([]), '0 天')

  // 超过单次上限时封顶为 MAX_STUDY_HEARTBEAT_MS（60 秒）
  recordStudyDuration(10 * 60 * 1000, { now: day1, storage })
  let stats = readStudyStats(storage)
  assert.equal(stats.totalMs, MAX_STUDY_HEARTBEAT_MS)
  assert.deepEqual(stats.days, [localDateKey(day1)])

  // 同一天再次累加不重复计天数
  recordStudyDuration(30 * 1000, { now: day1 + 60000, storage })
  stats = readStudyStats(storage)
  assert.equal(stats.totalMs, 90 * 1000)
  assert.equal(stats.days.length, 1)

  // 次日记录学习天数并累计 1.5 小时
  for (let i = 0; i < 90; i++) recordStudyDuration(60 * 1000, { now: day2 + i * 1000, storage })
  stats = readStudyStats(storage)
  assert.equal(formatStudyDays(stats.days), '2 天')
  assert.equal(formatStudyHours(stats.totalMs), '1.5 小时')
})

test('损坏存储与非法数值安全降级', () => {
  const broken = createMemoryStorage({ [STUDY_STATS_KEY]: '{bad json' })
  assert.deepEqual(readStudyStats(broken), { version: 1, totalMs: 0, days: [] })

  const dirty = createMemoryStorage({
    [STUDY_STATS_KEY]: JSON.stringify({ version: 1, totalMs: -100, days: ['2026-12-21', 'invalid', '2026-12-21'] }),
  })
  assert.deepEqual(readStudyStats(dirty), { version: 1, totalMs: 0, days: ['2026-12-21'] })

  const fresh = createMemoryStorage()
  recordStudyDay({ now: new Date(2026, 11, 21, 9, 0, 0).getTime(), storage: fresh })
  recordStudyDay({ now: new Date(2026, 11, 21, 21, 0, 0).getTime(), storage: fresh })
  assert.equal(formatStudyDays(readStudyStats(fresh).days), '1 天')
})

test('已掌握歌曲仅计入全部句子都掌握的歌曲，排除空歌词和部分掌握歌曲', () => {
  const songs = [
    { id: 's1', lines: [{ id: 0 }, { id: 1 }] },
    { id: 's2', lines: [{ id: 0 }, { id: 1 }, { id: 2 }] },
    { id: 's3', lines: [] },
    { id: 's4', lines: [{ id: 10 }] },
  ]
  const learnedBySong = {
    s1: [0, 1],          // 全部掌握 -> 计入
    s2: [0, 1],          // 仅 2/3 -> 不计入
    s3: [],              // 0 句 -> 不计入
    s4: [10, 999, 10],   // 含重复与无效行号，但有效行全部掌握 -> 计入
  }
  assert.equal(countMasteredSongs(songs, learnedBySong), 2)
})

test('标记整首歌全部掌握返回全部行 ID 与原快照，已全部掌握时幂等', () => {
  const song = { id: 'lemon', lines: [{ id: 1 }, { id: 2 }, { id: 3 }] }
  const initial = { lemon: [1], other: [9] }
  const first = markSongAllLearned(initial, song)
  assert.equal(first.changed, true)
  assert.deepEqual(first.previousIds, [1])
  assert.deepEqual(first.next.lemon, [1, 2, 3])
  assert.deepEqual(first.next.other, [9])
  assert.equal(countMasteredSongs([song], first.next), 1)

  const second = markSongAllLearned(first.next, song)
  assert.equal(second.changed, false)
  assert.equal(second.next, first.next)
})
