import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectCloudExtras, restoreCloudData } from '../src/lib/cloudData.js'
import { BACKUP_STORAGE_KEYS } from '../src/lib/learningBackup.js'
import { RECENT_SONGS_KEY, MAX_CLOUD_RECENT_SONGS } from '../src/lib/recentSongs.js'
import { PLAYLISTS_STORAGE_KEY } from '../src/lib/songLibrary.js'

function createStorage(initial = {}, failOnKey = '') {
  const map = new Map(Object.entries(initial))
  let armed = Boolean(failOnKey)
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem(key, value) {
      if (armed && key === failOnKey) {
        armed = false
        throw new Error(`模拟写入失败:${key}`)
      }
      map.set(key, String(value))
    },
    removeItem: key => map.delete(key),
  }
}

const song = id => ({ id, title: `曲-${id}`, artist: '测试', lyricsOnly: true, lines: [{ id: 0, start: 0, text: '句', translation: '' }] })

test('collectCloudExtras 保留内置项目歌曲并过滤幽灵 ID、截断超长列表且支持 Web 端关闭', async () => {
  const many = ['builtin-1', 'local-1', 'ghost-old', ...Array.from({ length: MAX_CLOUD_RECENT_SONGS + 20 }, (_, i) => `local-extra-${i}`)]
  const storage = createStorage({
    'uta-recent-learn-v1': 'builtin-1',
    'uta-recent-sing-v1': 'local-1',
    [RECENT_SONGS_KEY]: JSON.stringify(many),
  })
  const validSongIds = ['builtin-1', 'local-1', ...Array.from({ length: MAX_CLOUD_RECENT_SONGS + 20 }, (_, i) => `local-extra-${i}`)]
  const opts = {
    storage,
    validSongIds,
    loadAiSettingsFromDevice: async () => ({ base_url: 'https://api.deepseek.com', model: 'deepseek-chat', api_key: 'secret' }),
    readLocalProfile: () => ({ nickname: '测试' }),
    loadAvatarBlob: async () => null,
    listLyricChats: async () => [],
  }

  const androidExtras = await collectCloudExtras(false, opts)
  assert.equal(androidExtras.extras.recent.songs.length, MAX_CLOUD_RECENT_SONGS)
  assert.equal(androidExtras.extras.recent.songs[0], 'builtin-1')
  assert.equal(androidExtras.extras.recent.songs.includes('ghost-old'), false)

  const webExtras = await collectCloudExtras(false, { ...opts, includeRecentSongs: false })
  assert.equal(Object.hasOwn(webExtras.extras.recent, 'songs'), false)

  // 显式传入内存一致快照 recentSongIds 时，不读滞后的 localStorage
  const consistent = await collectCloudExtras(false, { ...opts, recentSongIds: ['local-1', 'builtin-1'] })
  assert.deepEqual(consistent.extras.recent.songs, ['local-1', 'builtin-1'])
})

test('restoreCloudData 整份覆盖保留内置项目歌 recent、合法空数组不回退 learn、旧备份回退 learn 且不破坏本机歌单', async () => {
  const basePlaylists = JSON.stringify([{ id: 'pl-1', name: '保留歌单', songIds: ['local-old'], createdAt: 1 }])
  const makeFixture = (extrasRecent, failOnKey = '') => {
    let songs = [song('local-old')]
    const storage = createStorage({
      ...Object.fromEntries(Object.values(BACKUP_STORAGE_KEYS).map(key => [key, '{}'])),
      [RECENT_SONGS_KEY]: JSON.stringify(['local-old']),
      [PLAYLISTS_STORAGE_KEY]: basePlaylists,
    }, failOnKey)
    const inspection = {
      cloudCatalog: true,
      manifest: {
        songs: [song('local-new')],
        progress: {},
        annotations: {},
        aiReviews: {},
        sentenceExplanations: {},
        artworkOverrides: {},
      },
      extras: {
        profile: { nickname: '云昵称' },
        chats: [],
        ai: { base_url: 'https://api.deepseek.com', model: 'deepseek-chat' },
        recent: extrasRecent,
      },
      avatar: null,
    }
    const adapters = {
      storage,
      loadLocalSongs: async () => songs,
      replaceLocalSongs: async next => { songs = next },
      digestCloudAudio: async () => '',
      collectCloudExtras: async () => ({
        extras: { profile: { nickname: '旧昵称' }, chats: [], ai: null, recent: { learn: 'local-old', sing: null, songs: ['local-old'] } },
        avatar: null,
      }),
      saveLocalProfile: async () => {},
      replaceLyricChats: async () => {},
      saveAiSettings: async () => {},
    }
    return { inspection, adapters, storage, get songs() { return songs } }
  }

  // 新版带 builtin 项目歌 + ghost：保留 builtin 和新本地歌，移除 ghost，不动歌单
  const f1 = makeFixture({ learn: 'local-new', sing: null, songs: ['builtin-1', 'local-new', 'ghost-x'] })
  await restoreCloudData(f1.inspection, { mode: 'replace', builtinSongIds: ['builtin-1'], adapters: f1.adapters })
  assert.deepEqual(JSON.parse(f1.storage.getItem(RECENT_SONGS_KEY)), ['builtin-1', 'local-new'])
  assert.equal(f1.storage.getItem(PLAYLISTS_STORAGE_KEY), basePlaylists)

  // 合法空数组 [] 视为有效空列表，不回退 learn
  const f2 = makeFixture({ learn: 'local-new', sing: null, songs: [] })
  await restoreCloudData(f2.inspection, { mode: 'replace', builtinSongIds: ['builtin-1'], adapters: f2.adapters })
  assert.deepEqual(JSON.parse(f2.storage.getItem(RECENT_SONGS_KEY)), [])

  // 旧备份缺少 songs 字段时回退有效 learn
  const f3 = makeFixture({ learn: 'builtin-1', sing: null })
  await restoreCloudData(f3.inspection, { mode: 'replace', builtinSongIds: ['builtin-1'], adapters: f3.adapters })
  assert.deepEqual(JSON.parse(f3.storage.getItem(RECENT_SONGS_KEY)), ['builtin-1'])

  // 写入 recent 途中失败：完整回滚歌曲、recent 和本机歌单
  const f4 = makeFixture({ learn: 'local-new', sing: null, songs: ['local-new'] }, RECENT_SONGS_KEY)
  await assert.rejects(
    restoreCloudData(f4.inspection, { mode: 'replace', builtinSongIds: ['builtin-1'], adapters: f4.adapters }),
    /模拟写入失败/
  )
  assert.deepEqual(f4.songs.map(s => s.id), ['local-old'])
  assert.deepEqual(JSON.parse(f4.storage.getItem(RECENT_SONGS_KEY)), ['local-old'])
  assert.equal(f4.storage.getItem(PLAYLISTS_STORAGE_KEY), basePlaylists)

  // Web 端（syncRecentSongs: false）不修改 uta-recent-songs-v1
  const f5 = makeFixture({ learn: 'local-new', sing: null, songs: ['local-new'] })
  await restoreCloudData(f5.inspection, { mode: 'replace', syncRecentSongs: false, adapters: f5.adapters })
  assert.deepEqual(JSON.parse(f5.storage.getItem(RECENT_SONGS_KEY)), ['local-old'])

  // 整份覆盖同时剔除不在恢复集内的幽灵 learn/sing
  const f6 = makeFixture({ learn: 'ghost-learn', sing: 'local-new', songs: ['local-new'] })
  await restoreCloudData(f6.inspection, { mode: 'replace', builtinSongIds: ['builtin-1'], adapters: f6.adapters })
  assert.equal(f6.storage.getItem('uta-recent-learn-v1'), null)
  assert.equal(f6.storage.getItem('uta-recent-sing-v1'), 'local-new')

  // 默认模式（add）通过 restoreCloudData 走增量导歌并合并 recent
  const f7 = makeFixture({ learn: 'local-new', sing: null, songs: ['local-new'] })
  const addResult = await restoreCloudData(f7.inspection, {
    mode: 'add',
    adapters: {
      storage: f7.storage,
      loadSongs: f7.adapters.loadLocalSongs,
      replaceSongs: f7.adapters.replaceLocalSongs,
    },
  })
  assert.deepEqual(addResult, { added: 1, skipped: 0 })
  assert.deepEqual(JSON.parse(f7.storage.getItem(RECENT_SONGS_KEY)), ['local-old', 'local-new'])

  // 回滚阶段即使 saveAiSettings 发生二次异常，其余可恢复的 localStorage 键与歌曲仍被完整回滚
  const f8 = makeFixture({ learn: 'local-new', sing: null, songs: ['local-new'] })
  f8.adapters.collectCloudExtras = async () => ({
    extras: { profile: { nickname: '旧昵称' }, chats: [], ai: { base_url: 'https://api.deepseek.com', model: 'deepseek-chat' }, recent: { learn: 'local-old', sing: null, songs: ['local-old'] } },
    avatar: null,
  })
  let aiCalls = 0
  f8.adapters.saveAiSettings = async () => { aiCalls++; throw new Error('模拟凭据异常') }
  await assert.rejects(
    restoreCloudData(f8.inspection, { mode: 'replace', builtinSongIds: ['builtin-1'], adapters: f8.adapters }),
    /恢复与回滚未完成/
  )
  assert.equal(aiCalls, 2)
  assert.deepEqual(f8.songs.map(s => s.id), ['local-old'])
  assert.deepEqual(JSON.parse(f8.storage.getItem(RECENT_SONGS_KEY)), ['local-old'])
})

// 使用真实恢复入口检查旧客户端操作不会绕过只添加规则。
test('日常预览无合并方案，拒绝旧合并请求，追加时保留已有掌握、熟词及歌单',async()=>{
  const learned=Array.from({length:38},(_,i)=>i)
  const storage=createStorage({
    [BACKUP_STORAGE_KEYS.progress]:JSON.stringify({learnedBySong:{a:learned}}),
    [PLAYLISTS_STORAGE_KEY]:'[]','uta-mastered-words-v1':'["本机熟词"]'
  })
  const song={id:'a',title:'甲',artist:'合成'}
  let songs=[song]
  const inspection={cloudCatalog:true,manifest:{songs:[song,{...song,id:'b',title:'乙'}],progress:{learnedBySong:{a:[],b:[0]}}}}
  const adapters={storage,loadSongs:async()=>songs,replaceSongs:async next=>{songs=next}}
  const before=new Map(storage.map)
  const preview=await restoreCloudData(inspection,{mode:'preview',adapters})
  assert.equal(preview.added,1)
  assert.ok(!('merge' in preview)&&!('token' in preview))
  await assert.rejects(restoreCloudData(inspection,{mode:'merge',adapters}),/仅支持添加新歌/)
  assert.deepEqual(storage.map,before)
  await restoreCloudData(inspection,{mode:'add',adapters})
  assert.deepEqual(songs.map(s=>s.id),['a','b'])
  assert.deepEqual(JSON.parse(storage.getItem(BACKUP_STORAGE_KEYS.progress)).learnedBySong,{a:learned,b:[0]})
  assert.equal(storage.getItem(PLAYLISTS_STORAGE_KEY),'[]')
  assert.equal(storage.getItem('uta-mastered-words-v1'),'["本机熟词"]')
})
