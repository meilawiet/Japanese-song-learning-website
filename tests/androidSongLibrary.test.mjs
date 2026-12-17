import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// 原变量仅包含默认组件；额外验证共用缩略图的 SSR。
let server, AndroidSongLibrary, PlaylistCover

before(async () => {
  if (!globalThis.localStorage) {
    globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
  }
  server = await createServer({
    ssr: { external: ['@faanau/kuromoji'] },
    server: { middlewareMode: true, watch: { ignored: ['**/.tools/**', '**/server/.venv/**'] } },
    appType: 'custom',
    logLevel: 'silent',
  })
  AndroidSongLibrary = (await server.ssrLoadModule('/src/components/AndroidSongLibrary.jsx')).default
  PlaylistCover = (await server.ssrLoadModule('/src/components/AndroidSongLibrary.jsx')).PlaylistCover
})

after(async () => { await server?.close() })

const sampleSongs = [
  { id: 'local-1', title: 'Lemon', artist: '米津玄师', createdAt: 200, isLocal: true, cloudPending: true, lines: [{ id: 0, start: 0, text: '夢ならば' }] },
  { id: 'local-2', title: '夜に駆ける', artist: 'YOASOBI', createdAt: 100, isLocal: true, lyricsOnly: true, lines: [{ id: 0, start: 0, text: '沈むように' }] },
]
const samplePlaylists = [
  { id: 'pl-1', name: '米津玄师', songIds: ['local-1', 'ghost-deleted'], createdAt: 1 },
]

// 使用真实的初始分类参数验证头部卡片，而非只匹配源码中的类名。
function renderPlaylist(overrides = {}) {
  return renderToStaticMarkup(createElement(AndroidSongLibrary, {
    songs: sampleSongs, search: '', playlists: samplePlaylists, initialTab: 'playlist:pl-1',
    onSearch() {}, onOpen() {}, artworkFor: song => ({ artworkUrl: `https://example.test/${song.id}.jpg` }),
    ...overrides,
  }))
}

test('选中歌单 SSR 展示封面头部、完整有效数量与唯一管理按钮，不随搜索筛选改变封面', () => {
  const html = renderPlaylist({ search: '不存在' })
  assert.match(html, /class="android-playlist-header" aria-label="歌单信息"/)
  assert.match(html, /aria-label="米津玄师的封面"/)
  assert.match(html, /src="https:\/\/example.test\/local-1.jpg"/)
  assert.match(html, /<h2>米津玄师<\/h2><p>1 首歌曲<\/p>/)
  assert.equal((html.match(/>管理歌单</g) || []).length, 1)
  assert.doesNotMatch(renderPlaylist({ initialTab: 'all' }), /class="android-playlist-header"/)
})

test('选歌弹层 SSR 只读展示自定义封面及信息卡，隐藏全部编辑与选图入口', () => {
  const customCoverUrl = 'data:image/png;base64,AAAA'
  const html = renderPlaylist({ selectionMode: true, playlists: [{ ...samplePlaylists[0], customCoverUrl }] })
  assert.match(html, /class="android-playlist-header"/)
  assert.match(html, /src="data:image\/png;base64,AAAA"/)
  assert.match(html, /<p>1 首歌曲<\/p>/)
  assert.doesNotMatch(html, /管理歌单|选择封面|恢复默认封面|type="file"|新建歌单|更多操作/)
})

test('空歌单及首歌无图 SSR 回退名称首字，缩略图支持自定义图片', () => {
  const html = renderPlaylist({ playlists: [{ ...samplePlaylists[0], name: 'lemon', songIds: ['ghost'] }] })
  assert.match(html, /aria-label="lemon的封面"><span aria-hidden="true">L<\/span>/)
  assert.match(html, /<p>0 首歌曲<\/p>/)
  const noArtwork = renderPlaylist({ artworkFor: () => null })
  assert.match(noArtwork, /aria-label="米津玄师的封面"><span aria-hidden="true">米<\/span>/)
  const thumbnail = renderToStaticMarkup(createElement(PlaylistCover, {
    small: true, playlist: { name: '米津', customCoverUrl: 'data:image/webp;base64,AAAA', songIds: [] }, songs: [],
  }))
  assert.match(thumbnail, /class="android-playlist-cover small"/)
  assert.match(thumbnail, /src="data:image\/webp;base64,AAAA"/)
})

test('主歌曲库渲染内置标签、自定义歌单（过滤幽灵计数）、新建歌单与排序按钮，并保留未下载暗色标记', () => {
  const html = renderToStaticMarkup(createElement(AndroidSongLibrary, {
    songs: sampleSongs,
    total: sampleSongs.length,
    search: '',
    onSearch() {},
    onImport() {},
    artworkFor: () => null,
    learnedBySong: {},
    recentSongIds: ['local-2'],
    playlists: samplePlaylists,
    activeSongId: 'local-2',
    onOpen() {},
  }))
  assert.match(html, /role="tablist"/)
  assert.match(html, />全部</)
  assert.match(html, />最近学习</)
  assert.match(html, />已掌握</)
  assert.match(html, />米津玄师<\/span><span class="android-library-tab-count">1</)
  assert.match(html, /aria-label="新建歌单"/)
  assert.match(html, /排序：最近导入/)
  assert.match(html, /cloud-pending/)
  assert.match(html, /待下载/)
  assert.match(html, /仅歌词/)
})

// 列表要在不进入单曲的情况下同时区分当前歌、云端状态和有效掌握句数。
test('紧凑列表默认显示有效掌握数，空格搜索不影响统计，选歌页使用同一返回入口', () => {
  const html = renderPlaylist({ initialTab: 'all', activeSongId: 'local-1', search: '  ',
    learnedBySong: { 'local-1': [0, 0, 10] } })
  assert.match(html, /android-library-songs list/)
  assert.match(html, /aria-current="true"[^>]+待下载，已掌握 1 \/ 1 句/)
  assert.match(html, /class="library-result-count" role="status">2 首/)
  assert.match(html, /android-library-progress mastered/)
  const picker = renderPlaylist({ selectionMode: true, onBack() {} })
  assert.match(picker, /aria-label="返回当前练习"/)
  assert.doesNotMatch(picker, /管理歌单|更多操作|新建歌单/)
})

test('无结果的分类允许跨分类搜索，仍显示命中数及总数', () => {
  const html = renderPlaylist({ search: '不存在' })
  assert.match(html, /在全部歌曲中查找/)
  assert.match(html, /class="library-result-count" role="status">0\/2 首/)
})

test('选歌弹层（selectionMode）共享标签与排序，但隐藏新建歌单与导入按钮', () => {
  const html = renderToStaticMarkup(createElement(AndroidSongLibrary, {
    selectionMode: true,
    songs: sampleSongs,
    total: sampleSongs.length,
    search: '',
    onSearch() {},
    artworkFor: () => null,
    learnedBySong: {},
    recentSongIds: ['local-1'],
    playlists: samplePlaylists,
    activeSongId: 'local-2',
    onOpen() {},
  }))
  assert.match(html, /选择歌曲/)
  assert.match(html, />米津玄师</)
  assert.match(html, /排序：最近导入/)
  assert.doesNotMatch(html, /aria-label="新建歌单"/)
  assert.doesNotMatch(html, /aria-label="导入歌曲"/)
})

test('歌曲库尚未加载完成时禁用新建歌单，防止误裁剪未水合歌单', () => {
  const html = renderToStaticMarkup(createElement(AndroidSongLibrary, {
    songs: [],
    total: 0,
    songsReady: false,
    search: '',
    onSearch() {},
    onImport() {},
    artworkFor: () => null,
    learnedBySong: {},
    recentSongIds: [],
    playlists: samplePlaylists,
    activeSongId: '',
    onOpen() {},
  }))
  assert.match(html, /aria-label="新建歌单"[^>]*disabled=""|disabled=""[^>]*aria-label="新建歌单"/)
})
