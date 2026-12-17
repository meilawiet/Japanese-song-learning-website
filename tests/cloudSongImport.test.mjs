import test from 'node:test'
import assert from 'node:assert/strict'
import { importCloudSongs } from '../src/lib/cloudSongImport.js'
import { BACKUP_STORAGE_KEYS } from '../src/lib/learningBackup.js'
import { readCloudAudioAsset } from '../src/lib/cloudSongBackup.js'
import { RECENT_SONGS_KEY } from '../src/lib/recentSongs.js'

// 中文说明：原创夹具模拟电脑旧记录与手机新记录，不触碰真实设备或云盘。
// 这些用例模拟互不相同的独立歌曲，异号同曲由 S2 专项测试覆盖。
const song = id => ({ id, title: '原创歌曲'+id, artist: '测试', lyricsOnly: true, lines: [{ id: 0, start: 0, text: '原创句', translation: '' }] })
function fixture() {
  let songs = [song('local-a'), song('local-phone')], writes = 0, fail = false
  const state = { progress: { learnedBySong: { 'local-a': [0, 1], 'local-phone': [0] }, reviewItems: [], favoriteSongIds: [], corrections: { 'local-a:0:0': '' }, meaningOverrides: { '本机': '释义' }, playbackRate: 0.5 }, annotations: { 'local-a': [{ id: 0, text: '本机缓存' }] }, aiReviews: { 'local-a': { note: '本机AI' } }, sentenceExplanations: { 'local-a': { 0: { note: '本机讲解' } } }, artworkOverrides: { 'local-a': { artworkUrl: '本机封面' } } }
  const memory = new Map(Object.entries(BACKUP_STORAGE_KEYS).map(([f, k]) => [k, JSON.stringify(state[f])]))
  memory.set('uta-mastered-words-v1', '["原熟词"]'); memory.set('uta-local-profile-v1', '原资料'); memory.set('uta-webdav-v1', '原配置')
  const original = new Map(memory), originalSongs = structuredClone(songs)
  const storage = { getItem: key => memory.get(key) ?? null, setItem(key, value) { if (fail && key === BACKUP_STORAGE_KEYS.annotations) { fail = false; throw Error('模拟存储满') } memory.set(key, value) }, removeItem: key => memory.delete(key) }
  const incoming = { cloudCatalog: true, manifest: { songs: [song('local-a'), song('local-new')], progress: { ...state.progress, learnedBySong: { 'local-a': [], 'local-new': [0] }, corrections: { 'local-a:0:0': '电脑旧读音', 'local-new:0:0': '新歌读音' }, reviewItems: [{ songId: 'local-new', lineId: 0 }], songSettings: { 'local-a': { language: 'zh' }, 'local-new': { language: 'ja' } }, playbackRate: 1 }, annotations: { 'local-a': [], 'local-new': [{ id: 0, text: '新缓存' }] }, sentenceExplanations: { 'local-a': {}, 'local-new': { 0: { note: '新歌讲解' } } }, aiReviews: {}, artworkOverrides: {} } }
  const adapters = { storage, loadSongs: async () => songs, replaceSongs: async value => { writes++; songs = value } }
  return { incoming, adapters, memory, original, originalSongs, state, get songs() { return songs }, get writes() { return writes }, failNext: () => { fail = true } }
}
test('电脑旧快照新增歌曲时保留手机歌曲、掌握、人工读音、AI解析及配置', async () => {
  const f = fixture(), result = await importCloudSongs(f.incoming, f.adapters)
  assert.deepEqual(result, { added: 1, skipped: 1 })
  assert.deepEqual(f.songs.slice(0, 2), f.originalSongs)
  const progress = JSON.parse(f.memory.get(BACKUP_STORAGE_KEYS.progress))
  assert.deepEqual(progress.learnedBySong, { 'local-a': [0, 1], 'local-phone': [0], 'local-new': [0] })
  assert.equal(progress.corrections['local-a:0:0'], '')
  assert.equal(progress.corrections['local-new:0:0'], '新歌读音')
  assert.equal(progress.playbackRate, 0.5)
  assert.deepEqual(progress.meaningOverrides, f.state.progress.meaningOverrides)
  for (const field of ['annotations', 'aiReviews', 'sentenceExplanations', 'artworkOverrides']) assert.deepEqual(JSON.parse(f.memory.get(BACKUP_STORAGE_KEYS[field]))['local-a'], f.state[field]['local-a'])
  assert.deepEqual(progress.songSettings['local-new'], { language: 'ja' })
  for (const key of ['uta-mastered-words-v1', 'uta-local-profile-v1', 'uta-webdav-v1']) assert.equal(f.memory.get(key), f.original.get(key))
})
test('重复导入不重置进度、不重复新增、不发生存储写入', async () => {
  const f = fixture(); await importCloudSongs(f.incoming, f.adapters)
  const before = new Map(f.memory), writes = f.writes
  assert.deepEqual(await importCloudSongs(f.incoming, f.adapters), { added: 0, skipped: 2 })
  assert.equal(f.writes, writes); assert.deepEqual(f.memory, before)
})
test('重新加入有残留本机进度的新歌时，云端旧记录不能覆盖本机记录', async () => {
  const f = fixture(), progress = JSON.parse(f.memory.get(BACKUP_STORAGE_KEYS.progress))
  progress.learnedBySong['local-new'] = [0, 1]
  progress.corrections['local-new:0:0'] = ''
  f.memory.set(BACKUP_STORAGE_KEYS.progress, JSON.stringify(progress))
  await importCloudSongs(f.incoming, f.adapters)
  const after = JSON.parse(f.memory.get(BACKUP_STORAGE_KEYS.progress))
  assert.deepEqual(after.learnedBySong['local-new'], [0, 1]); assert.equal(after.corrections['local-new:0:0'], '')
})
test('写入途中失败完整恢复原歌曲与逐字节学习记录', async () => {
  const f = fixture(); f.failNext()
  await assert.rejects(importCloudSongs(f.incoming, f.adapters), /模拟存储满/)
  assert.deepEqual(f.songs, f.originalSongs); assert.deepEqual(f.memory, f.original)
})
test('损坏的本机学习存储拒绝写入，不能当作空记录覆盖', async () => {
  const f = fixture(); f.memory.set(BACKUP_STORAGE_KEYS.progress, '{bad')
  await assert.rejects(importCloudSongs(f.incoming, f.adapters), SyntaxError)
  assert.equal(f.writes, 0); assert.deepEqual(f.songs, f.originalSongs)
})
test('新歌音频下载装配不修改学习存储，保留云目录歌词', async () => {
  const f = fixture(); await importCloudSongs(f.incoming, f.adapters)
  const before = new Map(f.memory), blob = new Blob(['原创音频']), sha256 = 'a'.repeat(64)
  const descriptor = { ...song('local-new'), lyricsOnly: false, cloudPending: true, cloudAudio: { name: '_uta-audio-' + sha256 + '.bin', size: blob.size, sha256, type: 'audio/wav' } }
  const downloaded = await readCloudAudioAsset(blob, descriptor)
  assert.equal(downloaded.cloudPending, false); assert.deepEqual(downloaded.lines, descriptor.lines); assert.deepEqual(f.memory, before)
})
test('新增导歌保留本机最近学习顺序在前，追加新歌的云端最近记录；失败时完整回滚 recent', async () => {
  const f = fixture()
  f.memory.set(RECENT_SONGS_KEY, JSON.stringify(['local-phone', 'local-a']))
  const incomingWithRecent = { ...f.incoming, extras: { recent: { songs: ['local-new', 'local-a', 'cloud-ignored'] } } }
  const result = await importCloudSongs(incomingWithRecent, f.adapters)
  assert.deepEqual(result, { added: 1, skipped: 1 })
  assert.deepEqual(JSON.parse(f.memory.get(RECENT_SONGS_KEY)), ['local-phone', 'local-a', 'local-new'])

  // 写入失败时回滚 recent
  const f2 = fixture()
  f2.memory.set(RECENT_SONGS_KEY, JSON.stringify(['local-phone']))
  f2.failNext()
  await assert.rejects(importCloudSongs(incomingWithRecent, f2.adapters), /模拟存储满/)
  assert.deepEqual(JSON.parse(f2.memory.get(RECENT_SONGS_KEY)), ['local-phone'])

  // 回滚阶段即使 replaceSongs 发生二次异常，所有学习存储键与 recent 仍逐键恢复
  const f3 = fixture()
  f3.memory.set(RECENT_SONGS_KEY, JSON.stringify(['local-phone']))
  let replaceCount = 0
  const flakyAdapters = {
    ...f3.adapters,
    replaceSongs: async value => {
      replaceCount++
      if (replaceCount === 2) throw new Error('模拟回滚 IDB 失败')
      return f3.adapters.replaceSongs(value)
    },
  }
  f3.failNext()
  await assert.rejects(importCloudSongs(incomingWithRecent, flakyAdapters), /添加新歌与回滚未完成/)
  assert.deepEqual(JSON.parse(f3.memory.get(RECENT_SONGS_KEY)), ['local-phone'])
  assert.equal(f3.memory.get(BACKUP_STORAGE_KEYS.progress), f3.original.get(BACKUP_STORAGE_KEYS.progress))
})
