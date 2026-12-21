import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markSongAllLearned } from '../src/lib/studyStats.js'
import {
  // 自动歌单与自定义歌单分别检验。
  BUILTIN_PLAYLISTS,
  buildBuiltinPlaylists,
  isBuiltinPlaylistId,
  MAX_PLAYLISTS,
  MAX_PLAYLIST_NAME_LENGTH,
  PLAYLISTS_STORAGE_KEY,
  countLearnedLines,
  countPlaylistSongs,
  createPlaylist,
  deletePlaylist,
  filterAndSortLibrarySongs,
  normalizePlaylistName,
  pruneDeletedSongFromPlaylists,
  readLibrarySort,
  readPlaylistsState,
  renamePlaylist,
  resolveLibraryTab,
  saveLibrarySort,
  savePlaylists,
  setPlaylistSongs,
  setSongPlaylists,
  updatePlaylistDetails,
  validatePlaylistName,
  // 封面规则与客户端缩略图处理的公开测试入口。
  normalizePlaylistCoverUrl,
  playlistCoverInitial,
  resolvePlaylistCover,
  compressPlaylistCover,
  MAX_PLAYLIST_COVER_BYTES,
} from '../src/lib/songLibrary.js'

function memoryStorage(initial = {}, { failWrites = false } = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem(key, value) {
      if (failWrites) throw new Error('quota exceeded')
      map.set(key, String(value))
    },
    removeItem: key => map.delete(key),
  }
}

const makeSong = (id, title, artist, createdAt, lineCount = 2, extra = {}) => ({
  id,
  title,
  artist,
  createdAt,
  isLocal: true,
  lines: Array.from({ length: lineCount }, (_, index) => ({ id: index, start: index, text: `句${index}`, translation: '' })),
  ...extra,
})

// 使用有效行号、重复和失效记录，确认三个分类严格分割活跃歌曲。
test('自动歌单互斥且覆盖全库，零行、零掌握和无效记录都归入未开始', () => {
  const songs = ['full','part','none','empty'].map((id,i) => makeSong(id,id,'',i,i === 3 ? 0 : 2))
  const progress = { full:[0,1,1,99], part:[0,0,99], none:[99], empty:[0], removed:[0,1] }
  const groups = buildBuiltinPlaylists(songs, progress)
  assert.deepEqual(groups.map(p => [p.id,p.name]), [
    ['builtin:mastered','已掌握'], ['builtin:learning','学习中'], ['builtin:unstarted','未开始'],
  ])
  assert.deepEqual(groups.map(p => p.songs.map(s => s.id)), [['full'],['part'],['none','empty']])
  const flat = groups.flatMap(p => p.songs)
  assert.equal(flat.length, songs.length)
  assert.deepEqual(new Set(flat), new Set(songs))
  assert.deepEqual(buildBuiltinPlaylists([]).map(p => p.songs), [[],[],[]])
  // 全库仍收录全部歌曲，同名自定义歌单按自己的编号和成员独立过滤。
  const playlists = [{id:'pl-1',name:'已掌握',songIds:['part','empty']}]
  assert.equal(filterAndSortLibrarySongs(songs, {tab:'all',playlists}).length, 4)
  assert.deepEqual(filterAndSortLibrarySongs(songs, {tab:'playlist:pl-1',playlists}).map(s => s.id), ['empty','part'])
})

test('单句标记、整首掌握、撤销和取消掌握后实时转组，自动封面只看组内最新歌曲', () => {
  const a = makeSong('a','甲','',1), b = makeSong('b','乙','',2), c = makeSong('c','丙','',3)
  const songs = [a,b,c]
  const groups = progress => buildBuiltinPlaylists(songs, progress)
  const counts = progress => groups(progress).map(p => p.songs.length)
  const partial = {a:[0],b:[1]}
  const all = markSongAllLearned(partial, b)
  assert.deepEqual(counts({}), [0,0,3])
  assert.deepEqual(counts(partial), [0,2,1])
  assert.deepEqual(counts(all.next), [1,1,1])
  assert.deepEqual(counts({...all.next,b:all.previousIds}), [0,2,1])
  assert.deepEqual(counts({...partial,b:[]}), [0,1,2])
  const learning = groups(partial)[1]
  assert.equal(resolvePlaylistCover(learning, songs, coverArtwork).url, 'https://example.test/b.jpg')
  assert.deepEqual(resolvePlaylistCover(learning, songs, s => s === b ? null : coverArtwork(s)), {url:'',initial:'学'})
  assert.deepEqual(resolvePlaylistCover(groups({})[0], songs, coverArtwork), {url:'',initial:'已'})
})

test('内置编号不可删改或持久化，50 个自定义名额全部可用', () => {
  const storage = memoryStorage()
  const builtin = buildBuiltinPlaylists([makeSong('a','甲','',1)])
  let custom = []
  for (let i = 0; i < MAX_PLAYLISTS; i++) {
    const result = createPlaylist(custom, '列表'+i, ['a'], {id:'pl-'+i,now:i})
    assert.ok(result.ok)
    custom = result.playlists
  }
  const mixed = [...builtin,...custom]
  for (const {id} of BUILTIN_PLAYLISTS) {
    assert.ok(isBuiltinPlaylistId(id))
    assert.equal(deletePlaylist(mixed,id), mixed)
    assert.equal(renamePlaylist(mixed,id,'改名').ok, false)
    assert.equal(deletePlaylist(custom,id), custom)
  }
  // 模拟误传展示数据和旧存储混入保留编号，双向都应隔离。
  assert.ok(savePlaylists(storage,mixed))
  assert.deepEqual(JSON.parse(storage.getItem(PLAYLISTS_STORAGE_KEY)),custom)
  storage.setItem(PLAYLISTS_STORAGE_KEY,JSON.stringify(mixed))
  const restored = readPlaylistsState(storage).playlists
  assert.deepEqual(restored,custom)
  assert.equal(createPlaylist(restored,'超额').ok,false)
  assert.equal(deletePlaylist(restored,'pl-0').length,49)
})

// 以下封面样本为内联微型图片，不依赖用户歌曲或本地文件。
const customCover = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const coverSongs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
const coverArtwork = song => ({ artworkUrl: `https://example.test/${song.id}.jpg` })
const coverPlaylist = { id: 'cover', name: '  lemon ', songIds: ['ghost', 'a', 'b'], customCoverUrl: '' }

test('空歌单按名称首个 Unicode 码点占位，拉丁字母大写，幽灵歌曲视为空', () => {
  // 原样本不含扩展拉丁字母；加入重音与全角字母，验证 Unicode 大写规则。
  // for (const [name, expected] of [[' Lemon', 'L'], ['米津玄师', '米'], [' \t🎵音乐', '🎵'], ['', '歌']]) {
  for (const [name, expected] of [[' Lemon', 'L'], ['étoile', 'É'], ['ｌemon', 'Ｌ'], ['米津玄师', '米'], [' \t🎵音乐', '🎵'], ['', '歌']]) {
    assert.equal(playlistCoverInitial(name), expected)
    assert.deepEqual(resolvePlaylistCover({ name, songIds: ['ghost'] }, coverSongs, coverArtwork), { url: '', initial: expected })
  }
})

test('自动封面取第一首有效歌曲，无图片回退名称，忽略歌曲库排列与后续图片', () => {
  assert.equal(resolvePlaylistCover(coverPlaylist, [...coverSongs].reverse(), coverArtwork).url, 'https://example.test/a.jpg')
  assert.deepEqual(resolvePlaylistCover(coverPlaylist, coverSongs, song => song.id === 'a' ? null : coverArtwork(song)), { url: '', initial: 'L' })
  assert.equal(resolvePlaylistCover(coverPlaylist, coverSongs.filter(song => song.id !== 'a'), coverArtwork).url, 'https://example.test/b.jpg')
})

test('单曲与批量新增均置顶，已有歌曲保序，移出首歌后自动回退', () => {
  const original = [coverPlaylist]
  const single = setSongPlaylists(original, 'c', ['cover'], ['a', 'b', 'c', 'd'])
  assert.deepEqual(single[0].songIds, ['c', 'a', 'b'])
  assert.equal(resolvePlaylistCover(single[0], coverSongs, coverArtwork).url, 'https://example.test/c.jpg')
  assert.deepEqual(setSongPlaylists(single, 'a', ['cover'])[0].songIds, ['c', 'a', 'b'])
  const removed = setSongPlaylists(single, 'c', [])
  assert.equal(resolvePlaylistCover(removed[0], coverSongs, coverArtwork).url, 'https://example.test/a.jpg')
  // 目标列表即使重排旧歌，也只将新增歌曲按目标顺序前置。
  const bulk = setPlaylistSongs(original, 'cover', ['b', 'd', 'a', 'c', 'd', 'ghost'], ['a', 'b', 'c', 'd'])
  assert.deepEqual(bulk[0].songIds, ['d', 'c', 'a', 'b'])
  assert.equal(resolvePlaylistCover(bulk[0], coverSongs, coverArtwork).url, 'https://example.test/d.jpg')
  const detailed = updatePlaylistDetails(original, 'cover', '新名称', ['b', 'c', 'a'])
  assert.deepEqual(detailed.playlists[0].songIds, ['c', 'a', 'b'])
  assert.deepEqual(original[0].songIds, ['ghost', 'a', 'b']) // 不修改传入数据。
})

test('自定义封面锁定，加入、移出、删歌、清空均保留，显式恢复才回到自动封面', () => {
  const created = createPlaylist([], 'Lemon', ['a', 'b'], { id: 'cover', customCoverUrl: customCover })
  assert.equal(created.playlist.customCoverUrl, customCover)
  const variants = [
    setSongPlaylists(created.playlists, 'c', ['cover']),
    setSongPlaylists(created.playlists, 'a', []),
    setPlaylistSongs(created.playlists, 'cover', []),
    pruneDeletedSongFromPlaylists(created.playlists, 'a'),
    updatePlaylistDetails(created.playlists, 'cover', 'Lemon', ['c', 'a']).playlists,
  ]
  for (const list of variants) {
    assert.equal(list[0].customCoverUrl, customCover)
    assert.equal(resolvePlaylistCover(list[0], coverSongs, coverArtwork).url, customCover)
  }
  assert.equal(resolvePlaylistCover({ ...created.playlist, songIds: [] }, [], coverArtwork).url, customCover)
  const reset = updatePlaylistDetails(created.playlists, 'cover', 'Lemon', ['a', 'b', 'c'], null, { customCoverUrl: '' })
  assert.equal(reset.playlists[0].customCoverUrl, '')
  assert.equal(resolvePlaylistCover(reset.playlists[0], coverSongs, coverArtwork).url, 'https://example.test/c.jpg')
  const emptyReset = updatePlaylistDetails(created.playlists, 'cover', '米津玄师', [], null, { customCoverUrl: '' })
  assert.deepEqual(resolvePlaylistCover(emptyReset.playlists[0], coverSongs, coverArtwork), { url: '', initial: '米' })
  const replacement = customCover.replace('gif', 'png')
  assert.equal(updatePlaylistDetails(created.playlists, 'cover', 'Lemon', [], null, { customCoverUrl: replacement }).playlists[0].customCoverUrl, replacement)
})

test('封面白名单在读取、创建、更新、写入时生效，旧数据默认空串，写入失败不改输入', () => {
  for (const mime of ['jpeg', 'png', 'webp', 'gif']) {
    const value = `data:image/${mime};base64,AAAA`
    assert.equal(normalizePlaylistCoverUrl(value), value)
  }
  const invalid = [undefined, null, 42, {}, '', 'https://example.test/a.jpg', 'javascript:alert(1)',
    'data:image/svg+xml;base64,AAAA', 'data:text/html;base64,AAAA', 'data:image/png;base64,',
    'data:image/png;base64,abc', 'data:image/png;base64,AA=A', 'data:image/png;base64,!!!!',
    'data:image/png;base64,AAAA\n', 'data:image/png;base64,' + 'A'.repeat(300000)]
  for (const value of invalid) {
    assert.equal(normalizePlaylistCoverUrl(value), '')
    const raw = [{ ...coverPlaylist, customCoverUrl: value }]
    const storage = memoryStorage({ [PLAYLISTS_STORAGE_KEY]: JSON.stringify(raw) })
    assert.equal(readPlaylistsState(storage).playlists[0].customCoverUrl, '')
    assert.equal(savePlaylists(storage, raw), true)
    assert.equal(JSON.parse(storage.getItem(PLAYLISTS_STORAGE_KEY))[0].customCoverUrl, '')
    assert.equal(createPlaylist([], '名称', [], { customCoverUrl: value }).playlist.customCoverUrl, '')
    assert.equal(updatePlaylistDetails([coverPlaylist], 'cover', '名称', [], null, { customCoverUrl: value }).playlists[0].customCoverUrl, '')
    assert.equal(resolvePlaylistCover(raw[0], coverSongs, coverArtwork).url, 'https://example.test/a.jpg')
  }
  const storage = memoryStorage()
  const original = [{ ...coverPlaylist, customCoverUrl: customCover }]
  assert.equal(savePlaylists(storage, original), true)
  assert.equal(readPlaylistsState(storage).playlists[0].customCoverUrl, customCover)
  assert.equal(savePlaylists(memoryStorage({}, { failWrites: true }), original), false)
  assert.equal(original[0].customCoverUrl, customCover)
})

test('图片文件类型、空文件与超大文件在解码前明确拒绝', async () => {
  await assert.rejects(compressPlaylistCover({ type: 'image/svg+xml', size: 100 }), /JPG、PNG、WebP 或 GIF/)
  await assert.rejects(compressPlaylistCover({ type: 'image/png', size: 0 }), /为空/)
  await assert.rejects(compressPlaylistCover({ type: 'image/png', size: 20 * 1024 * 1024 + 1 }), /20 MB/)
})

// 浏览器边界用最小 Canvas/Image 替身验证裁剪参数、失败释放和压缩上限。
test('客户端缩略图居中等比裁剪、限制 320px/200KB，解码与 Canvas 失败释放对象 URL', async t => {
  const imageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Image')
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  let failDecode = false, largePixels = false, output = 'data:image/jpeg;base64,AAAA', contextAvailable = true
  let released = 0, drawArgs, canvas, qualities = []
  t.mock.method(URL, 'createObjectURL', () => 'blob:cover-test')
  t.mock.method(URL, 'revokeObjectURL', () => { released++ })
  globalThis.Image = class {
    naturalWidth = 1200
    get naturalHeight() { return largePixels ? 100000 : 600 }
    set src(value) { if (value) queueMicrotask(() => failDecode ? this.onerror?.() : this.onload?.()) }
  }
  globalThis.document = { createElement() {
    canvas = {
      getContext: () => contextAvailable ? { fillRect() {}, drawImage(...args) { drawArgs = args } } : null,
      toDataURL(type, quality) { assert.equal(type, 'image/jpeg'); qualities.push(quality); return output },
    }
    return canvas
  } }
  try {
    const file = { type: 'image/png', size: 100 }
    assert.equal(await compressPlaylistCover(file), output)
    assert.equal(canvas.width, 320)
    assert.equal(canvas.height, 320)
    assert.deepEqual(drawArgs.slice(1), [300, 0, 600, 600, 0, 0, 320, 320])
    assert.equal(released, 1)
    failDecode = true
    await assert.rejects(compressPlaylistCover(file), /解码失败/)
    failDecode = false
    largePixels = true
    await assert.rejects(compressPlaylistCover(file), /尺寸无效或过大/)
    largePixels = false
    contextAvailable = false
    await assert.rejects(compressPlaylistCover(file), /无法处理图片/)
    contextAvailable = true
    output = 'data:image/jpeg;base64,' + 'A'.repeat(4 * Math.ceil((MAX_PLAYLIST_COVER_BYTES + 3) / 3))
    qualities = []
    await assert.rejects(compressPlaylistCover(file), /超过 200 KB/)
    assert.deepEqual(qualities, [0.85, 0.7, 0.5, 0.3])
    assert.equal(released, 5)
  } finally {
    if (imageDescriptor) Object.defineProperty(globalThis, 'Image', imageDescriptor)
    else delete globalThis.Image
    if (documentDescriptor) Object.defineProperty(globalThis, 'document', documentDescriptor)
    else delete globalThis.document
  }
})

test('歌单名称校验支持去除零宽字符、忽略大小写判重、按码点计 24 字与 50 个上限', () => {
  assert.equal(normalizePlaylistName(' \u200B米津玄师\uFEFF '), '米津玄师')
  assert.equal(validatePlaylistName([], ' \u200B\uFEFF ').ok, false)
  assert.equal(validatePlaylistName([], '🎵'.repeat(MAX_PLAYLIST_NAME_LENGTH)).ok, true)
  assert.equal(validatePlaylistName([], '🎵'.repeat(MAX_PLAYLIST_NAME_LENGTH + 1)).ok, false)

  const created = createPlaylist([], 'Yonezu', ['s1'], { now: 10, id: 'pl-1' })
  assert.equal(created.ok, true)
  assert.equal(validatePlaylistName(created.playlists, ' yonezu ').ok, false)
  assert.equal(validatePlaylistName(created.playlists, 'YONEZU', 'pl-1').ok, true)

  let list = created.playlists
  for (let index = 2; index <= MAX_PLAYLISTS; index++) {
    const next = createPlaylist(list, `歌单${index}`, [], { now: index * 10, id: `pl-${index}` })
    assert.equal(next.ok, true)
    list = next.playlists
  }
  const overflow = createPlaylist(list, '第51个歌单', [], { now: 999 })
  assert.equal(overflow.ok, false)
  assert.match(overflow.error, /50/)
})

test('歌单 CRUD、多歌单归属、未下载歌曲收录、删歌清理保留空歌单与损坏 JSON 保护', () => {
  const validIds = new Set(['s1', 's2', 's3'])
  const first = createPlaylist([], '米津玄师', ['s1', 's2', 'ghost', 's1'], { now: 100, id: 'pl-a', validSongIds: validIds })
  const second = createPlaylist(first.playlists, '日语抒情', ['s2'], { now: 200, id: 'pl-b', validSongIds: validIds })
  assert.deepEqual(second.playlists[0].songIds, ['s1', 's2'])

  // 同一首歌同时归属多个歌单，并支持一次调整归属
  const updatedMembership = setSongPlaylists(second.playlists, 's1', ['pl-a', 'pl-b'], validIds)
  // 原追加顺序：assert.deepEqual(updatedMembership.find(p => p.id === 'pl-b').songIds, ['s2', 's1'])
  assert.deepEqual(updatedMembership.find(p => p.id === 'pl-b').songIds, ['s1', 's2']) // 新歌置顶。

  // 修改歌单名与批量收录列表
  const edited = updatePlaylistDetails(updatedMembership, 'pl-b', '睡前听', ['s3'], validIds)
  assert.equal(edited.ok, true)
  assert.equal(edited.playlists.find(p => p.id === 'pl-b').name, '睡前听')
  assert.deepEqual(edited.playlists.find(p => p.id === 'pl-b').songIds, ['s3'])

  // 删歌后从歌单移除引用，但保留空歌单本身
  const pruned = pruneDeletedSongFromPlaylists(edited.playlists, 's3')
  assert.equal(pruned.length, 2)
  assert.deepEqual(pruned.find(p => p.id === 'pl-b').songIds, [])

  // 删歌单只删分组
  const removed = deletePlaylist(pruned, 'pl-b')
  assert.deepEqual(removed.map(p => p.id), ['pl-a'])

  // 损坏 JSON 返回 corrupted:true 且不覆盖原值；写入失败返回 false
  const broken = memoryStorage({ [PLAYLISTS_STORAGE_KEY]: '{broken' })
  const readBroken = readPlaylistsState(broken)
  assert.deepEqual(readBroken, { playlists: [], corrupted: true })
  assert.equal(broken.getItem(PLAYLISTS_STORAGE_KEY), '{broken')

  const fullStorage = memoryStorage({}, { failWrites: true })
  assert.equal(savePlaylists(fullStorage, removed), false)

  // 有效计数实时过滤幽灵 ID
  assert.equal(countPlaylistSongs({ songIds: ['s1', 'ghost', 's1'] }, validIds), 1)
  assert.deepEqual(setPlaylistSongs(removed, 'pl-a', ['s2', 'ghost'], validIds)[0].songIds, ['s2'])
  assert.equal(renamePlaylist(removed, 'missing', '新名').ok, false)

  // readPlaylistsState 过滤非法项、重复 ID、重复名称、超长名并按 createdAt 升序
  const messy = memoryStorage({
    [PLAYLISTS_STORAGE_KEY]: JSON.stringify([
      null,
      { id: 'p2', name: 'B组', songIds: ['s1'], createdAt: 20 },
      { id: 'p2', name: '重复ID', songIds: [], createdAt: 30 },
      { id: 'p3', name: 'b组', songIds: [], createdAt: 40 },
      { id: 'p4', name: '超'.repeat(MAX_PLAYLIST_NAME_LENGTH + 1), songIds: [], createdAt: 50 },
      { id: 'p1', name: 'A组', songIds: ['s2', 's2', 123], createdAt: 10 },
    ]),
  })
  const parsed = readPlaylistsState(messy)
  assert.equal(parsed.corrupted, false)
  assert.deepEqual(parsed.playlists.map(item => item.id), ['p1', 'p2'])
  assert.deepEqual(parsed.playlists[0].songIds, ['s2'])
})

test('内置标签口径：已掌握对重复 lineId 去重、最近学习含部分进度与重温的已掌握歌曲、未下载歌可留在歌单中', () => {
  const songs = [
    makeSong('s-mastered', '已掌握歌', 'A', 100, 2),
    makeSong('s-dup-bug', '重复句号歌', 'B', 200, 2),
    makeSong('s-progress', '学了一半', 'C', 300, 3),
    makeSong('s-pending', 'Lemon', '米津玄师', 400, 2, { cloudPending: true }),
    makeSong('s-fresh', '全新未学', 'D', 500, 2),
  ]
  const learnedBySong = {
    's-mastered': [0, 1],
    's-dup-bug': [0, 0], // 重复 ID 不得误判为已掌握
    's-progress': [1],
    's-pending': [],
  }
  const playlists = [{ id: 'pl-yonezu', name: '米津玄师', songIds: ['s-pending', 's-mastered', 'ghost'], createdAt: 1 }]

  assert.equal(countLearnedLines(songs[1], learnedBySong), 1)

  const mastered = filterAndSortLibrarySongs(songs, { tab: 'mastered', learnedBySong, recentSongIds: ['s-mastered'] })
  assert.deepEqual(mastered.map(s => s.id), ['s-mastered'])

  // 最近学习：最近打开过的已掌握歌曲 + 有部分进度的歌曲（未打开过也在）
  const recent = filterAndSortLibrarySongs(songs, { tab: 'recent', sort: 'recent', learnedBySong, recentSongIds: ['s-mastered'] })
  assert.deepEqual(recent.map(s => s.id), ['s-mastered', 's-progress', 's-dup-bug'])

  // 自定义歌单包含未下载歌曲且搜索叠加有效
  const inPlaylist = filterAndSortLibrarySongs(songs, { tab: 'playlist:pl-yonezu', playlists, learnedBySong })
  assert.deepEqual(inPlaylist.map(s => s.id), ['s-pending', 's-mastered'])
  assert.equal(inPlaylist[0].cloudPending, true)

  const searched = filterAndSortLibrarySongs(songs, { tab: 'playlist:pl-yonezu', search: 'lemon', playlists, learnedBySong })
  assert.deepEqual(searched.map(s => s.id), ['s-pending'])

  // 不存在的歌单标签安全回退 all
  assert.equal(resolveLibraryTab('playlist:gone', playlists), 'all')
})

test('四种排序与 createdAt 缺失/非法/同毫秒稳定兜底、空歌手放最后、排序持久化容错', () => {
  const songs = [
    makeSong('s-no-time-b', 'Beta', '', undefined, 2),
    makeSong('s-no-time-a', 'Alpha', '   ', 'bad-date', 2),
    makeSong('s-old', 'OldSong', '米津玄师', 100, 2),
    makeSong('s-mid-2', 'SameTimeB', 'Aimer', 200, 2),
    makeSong('s-mid-1', 'SameTimeA', 'Aimer', 200, 2),
    makeSong('s-new', 'NewSong', 'YOASOBI', 300, 2),
  ]

  // 最近导入：有效时间降序，缺失排最后
  const desc = filterAndSortLibrarySongs(songs, { tab: 'all', sort: 'imported-desc' })
  assert.deepEqual(desc.map(s => s.id), ['s-new', 's-mid-1', 's-mid-2', 's-old', 's-no-time-a', 's-no-time-b'])

  // 最早导入：有效时间升序，缺失同样排最后
  const asc = filterAndSortLibrarySongs(songs, { tab: 'all', sort: 'imported-asc' })
  assert.deepEqual(asc.map(s => s.id), ['s-old', 's-mid-1', 's-mid-2', 's-new', 's-no-time-a', 's-no-time-b'])

  // 最近学习：按 recentSongIds 顺序在前，其余按最近导入兜底
  const recent = filterAndSortLibrarySongs(songs, { tab: 'all', sort: 'recent', recentSongIds: ['s-old', 's-no-time-b'] })
  assert.deepEqual(recent.map(s => s.id), ['s-old', 's-no-time-b', 's-new', 's-mid-1', 's-mid-2', 's-no-time-a'])

  // 歌手排序：非空按 collator，同歌手按歌名，空歌手统一放最后
  const byArtist = filterAndSortLibrarySongs(songs, { tab: 'all', sort: 'artist' })
  assert.deepEqual(byArtist.slice(-2).map(s => s.id), ['s-no-time-a', 's-no-time-b'])
  assert.equal(byArtist.findIndex(s => s.id === 's-mid-1') < byArtist.findIndex(s => s.id === 's-mid-2'), true)

  const storage = memoryStorage()
  assert.equal(readLibrarySort(storage), 'imported-desc')
  assert.equal(saveLibrarySort(storage, 'artist'), true)
  assert.equal(readLibrarySort(storage), 'artist')
  assert.equal(saveLibrarySort(storage, 'invalid'), false)
})

// 全库封面随导入日期变化，不取用户选定排序中的第一首，普通同名歌单保持原行为。
test('我的收藏自动取最近导入歌曲，自选图优先，恢复后重新跟随',()=>{
  const list={name:'我的收藏',isCollection:true}
  const old={id:'a',createdAt:2},latest={id:'b',createdAt:3},next={id:'c',createdAt:4}
  const url=(songs,customCoverUrl='')=>resolvePlaylistCover({...list,customCoverUrl},songs,coverArtwork).url
  assert.equal(url([old,latest,{id:'undated'}]),coverArtwork(latest).artworkUrl)
  assert.equal(url([latest,old]),coverArtwork(latest).artworkUrl)
  assert.equal(url([old,latest,next],customCover),customCover)
  assert.equal(url([old,latest,next]),coverArtwork(next).artworkUrl)
  assert.equal(url([old,latest],'https://example.test/invalid'),coverArtwork(latest).artworkUrl)
  assert.equal(url([]),'')
  assert.equal(url([],customCover),customCover)
  assert.equal(resolvePlaylistCover(list,[old,latest],s=>s===old?coverArtwork(s):null).url,'')
  assert.equal(resolvePlaylistCover({name:list.name,songIds:['a']},[latest,old],coverArtwork).url,coverArtwork(old).artworkUrl)
})
