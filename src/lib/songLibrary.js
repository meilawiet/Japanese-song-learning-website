export const PLAYLISTS_STORAGE_KEY = 'uta-song-playlists-v1'
// 「我的收藏」是全库视图，仅单独保存本机封面，不写入自定义歌单或歌曲数据。
export const COLLECTION_COVER_KEY = 'uta-collection-cover-v1'
export const LIBRARY_SORT_STORAGE_KEY = 'uta-android-library-sort-v1'
export const MAX_PLAYLISTS = 50
export const MAX_PLAYLIST_NAME_LENGTH = 24

// 固定顺序的只读视图，按编号识别，允许自定义歌单与它们同名。
export const BUILTIN_PLAYLISTS = [
  { id: 'builtin:mastered', name: '已掌握' },
  { id: 'builtin:learning', name: '学习中' },
  { id: 'builtin:unstarted', name: '未开始' },
]

export function isBuiltinPlaylistId(id) {
  return BUILTIN_PLAYLISTS.some(playlist => playlist.id === id)
}

// 本机封面仅接受有界的图片 data URL，禁止远程地址、SVG 和非规范 base64。
export const MAX_PLAYLIST_COVER_LENGTH = 300000
export const MAX_PLAYLIST_COVER_BYTES = 200 * 1024
export function normalizePlaylistCoverUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_PLAYLIST_COVER_LENGTH) return ''
  return /^data:image\/(jpeg|png|webp|gif);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
    && value.split(',')[1] ? value : ''
}

// 按 Unicode 码点取名称首字，保留非拉丁文字与 emoji 的完整码点。
export function playlistCoverInitial(name) {
  const first = Array.from(normalizePlaylistName(name))[0] || '歌'
  // 原判断仅覆盖 ASCII：return /[a-z]/i.test(first) ? first.toUpperCase() : first
  return /\p{Script=Latin}/u.test(first) ? first.toUpperCase() : first // 也支持带重音及全角拉丁字母。
}

// 只检查第一首有效歌曲；其无封面时回退名称，不继续寻找后面的图片。
export function resolvePlaylistCover(playlist, songs = [], artworkFor = () => null) {
  const initial = playlistCoverInitial(playlist?.name)
  const custom = normalizePlaylistCoverUrl(playlist?.customCoverUrl)
  if (custom) return { url: custom, initial }
  // 全库封面采用「最近导入」的同一时间与并列规则，独立于当前排序、播放记录和歌单顺序。
  // 原 if (playlist?.isCollection) 只处理全库。自动歌单仅在自己的歌曲中选最新一首。
  if (playlist?.isCollection || isBuiltinPlaylistId(playlist?.id)) {
    // 原 const newest = songs.reduce((best, song) =>
    const candidates = playlist.isCollection ? songs : playlist.songs
    const newest = (candidates || []).reduce((best, song) =>
      !best || compareImported(song, best, 'desc') < 0 ? song : best, null)
    return { url: newest ? artworkFor(newest)?.artworkUrl || '' : '', initial }
  }
  const byId = new Map(songs.map(song => [song.id, song]))
  const first = (playlist?.songIds || []).find(id => byId.has(id))
  return { url: first ? artworkFor(byId.get(first))?.artworkUrl || '' : '', initial }
}

// 客户端解码后居中等比裁剪；大文件与超大像素拒绝，输出始终小于 200 KB。
export async function compressPlaylistCover(file) {
  if (!file || !/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error('请选择 JPG、PNG、WebP 或 GIF 图片。')
  if (!file.size || file.size > 20 * 1024 * 1024) throw new Error('图片为空或超过 20 MB，请选择较小的图片。')
  const source = URL.createObjectURL(file)
  const image = new Image()
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('图片解码超时，请换一张图片。')), 15000)
      image.onload = () => { clearTimeout(timer); resolve() }
      image.onerror = () => { clearTimeout(timer); reject(new Error('图片无效或解码失败，请换一张图片。')) }
      image.src = source
    })
    const width = image.naturalWidth, height = image.naturalHeight
    if (!width || !height || width * height > 32000000) throw new Error('图片尺寸无效或过大，请选择较小的图片。')
    const canvas = document.createElement('canvas')
    const side = Math.min(width, height)
    canvas.width = canvas.height = Math.min(320, side)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('当前设备无法处理图片，请重试。')
    context.fillStyle = '#fff' // 透明图片转 JPEG 时使用白色底色。
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.85, 0.7, 0.5, 0.3]) {
      const url = canvas.toDataURL('image/jpeg', quality)
      const payload = url.split(',')[1] || ''
      const bytes = payload.length * 3 / 4 - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0)
      if (normalizePlaylistCoverUrl(url) && bytes <= MAX_PLAYLIST_COVER_BYTES) return url
    }
    throw new Error('图片压缩后仍超过 200 KB，请换一张图片。')
  } finally {
    image.onload = image.onerror = null
    image.src = ''
    URL.revokeObjectURL(source)
  }
}

export const LIBRARY_SORT_OPTIONS = [
  { id: 'imported-desc', label: '最近导入' },
  { id: 'imported-asc', label: '最早导入' },
  { id: 'recent', label: '最近学习' },
  { id: 'artist', label: '歌手（A–Z）' },
]

const VALID_SORTS = new Set(LIBRARY_SORT_OPTIONS.map(option => option.id))
const INVISIBLE_CHARS = /[\u200B-\u200D\u2060\uFEFF]/gu

function createTextCollator() {
  try {
    return new Intl.Collator(['zh-CN', 'ja', 'en'], { numeric: true, sensitivity: 'base' })
  } catch {
    try {
      return new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    } catch {
      return { compare: (left, right) => String(left).localeCompare(String(right)) }
    }
  }
}

const textCollator = createTextCollator()

export function normalizeSongSearch(value) {
  return String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

export function normalizePlaylistName(name) {
  if (typeof name !== 'string') return ''
  return name.replace(INVISIBLE_CHARS, '').trim()
}

export function playlistNameKey(name) {
  return normalizePlaylistName(name).normalize('NFKC').toLowerCase()
}

export function validatePlaylistName(playlists, rawName, excludeId = '') {
  const name = normalizePlaylistName(rawName)
  if (!name) return { ok: false, name: '', error: '请输入歌单名称。' }
  if (Array.from(name).length > MAX_PLAYLIST_NAME_LENGTH) {
    return { ok: false, name, error: `歌单名称最多 ${MAX_PLAYLIST_NAME_LENGTH} 个字。` }
  }
  const key = playlistNameKey(name)
  const duplicated = (Array.isArray(playlists) ? playlists : []).some(
    playlist => playlist.id !== excludeId && playlistNameKey(playlist.name) === key
  )
  if (duplicated) return { ok: false, name, error: '已有同名歌单，请换一个名称。' }
  return { ok: true, name, error: '' }
}

function normalizeSongIdList(songIds, validSongIds = null) {
  if (!Array.isArray(songIds)) return []
  const allowed = validSongIds == null ? null : (validSongIds instanceof Set ? validSongIds : new Set(validSongIds))
  const seen = new Set()
  const result = []
  for (const id of songIds) {
    if (typeof id !== 'string' || !id) continue
    if (allowed && !allowed.has(id)) continue
    if (seen.has(id)) continue
    seen.add(id)
    result.push(id)
  }
  return result
}

// 读取歌单时区分“无数据”和“损坏 JSON”，损坏时保留原字符串不在启动阶段覆盖。
export function readPlaylistsState(storage) {
  let raw = null
  try {
    raw = storage.getItem(PLAYLISTS_STORAGE_KEY)
  } catch {
    return { playlists: [], corrupted: false }
  }
  if (raw == null || raw === '') return { playlists: [], corrupted: false }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { playlists: [], corrupted: true }
  }
  if (!Array.isArray(parsed)) return { playlists: [], corrupted: true }
  const seenIds = new Set()
  const seenNames = new Set()
  const entries = []
  parsed.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : ''
    // 保留编号不能占用自定义歌单名额或进入编辑器。
    if (isBuiltinPlaylistId(id)) return
    const name = normalizePlaylistName(item.name)
    if (!id || !name || Array.from(name).length > MAX_PLAYLIST_NAME_LENGTH) return
    const nameKey = playlistNameKey(name)
    if (seenIds.has(id) || seenNames.has(nameKey)) return
    seenIds.add(id)
    seenNames.add(nameKey)
    const createdAt = typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : 0
    entries.push({
      // 原字段：playlist: { id, name, songIds: normalizeSongIdList(item.songIds), createdAt },
      playlist: { id, name, songIds: normalizeSongIdList(item.songIds), createdAt, customCoverUrl: normalizePlaylistCoverUrl(item.customCoverUrl) },
      index,
    })
  })
  entries.sort((left, right) => (left.playlist.createdAt - right.playlist.createdAt) || (left.index - right.index))
  return {
    playlists: entries.slice(0, MAX_PLAYLISTS).map(entry => entry.playlist),
    corrupted: false,
  }
}

export function readPlaylists(storage) {
  return readPlaylistsState(storage).playlists
}

export function savePlaylists(storage, playlists) {
  try {
    // 原写入：storage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(playlists))
    // 原 storage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(playlists.map(playlist => ({
    // 即使调用者误传展示列表，也不保存自动歌单或其歌曲内容。
    const custom = playlists.filter(playlist => !isBuiltinPlaylistId(playlist.id))
    storage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(custom.map(playlist => ({
      ...playlist, customCoverUrl: normalizePlaylistCoverUrl(playlist.customCoverUrl),
    }))))
    return true
  } catch {
    return false
  }
}

function generatePlaylistId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `pl-${crypto.randomUUID()}`
  }
  return `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function createPlaylist(playlists, rawName, songIds = [], options = {}) {
  const list = Array.isArray(playlists) ? playlists : []
  if (list.length >= MAX_PLAYLISTS) {
    return { ok: false, playlists: list, playlist: null, error: `最多只能创建 ${MAX_PLAYLISTS} 个歌单。` }
  }
  const checked = validatePlaylistName(list, rawName)
  if (!checked.ok) return { ok: false, playlists: list, playlist: null, error: checked.error }
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  let id = typeof options.id === 'string' && options.id ? options.id : generatePlaylistId()
  while (list.some(item => item.id === id)) id = generatePlaylistId()
  const playlist = {
    id,
    name: checked.name,
    songIds: normalizeSongIdList(songIds, options.validSongIds ?? null),
    createdAt: now,
    customCoverUrl: normalizePlaylistCoverUrl(options.customCoverUrl), // 自定义封面仅随本机歌单保存。
  }
  return { ok: true, playlists: [...list, playlist], playlist, error: '' }
}

export function renamePlaylist(playlists, playlistId, rawName) {
  const list = Array.isArray(playlists) ? playlists : []
  // 自动歌单不接受来自编辑器的写操作。
  if (isBuiltinPlaylistId(playlistId)) return { ok: false, playlists: list, error: '自动歌单不可编辑。' }
  const target = list.find(item => item.id === playlistId)
  if (!target) return { ok: false, playlists: list, error: '歌单不存在。' }
  const checked = validatePlaylistName(list, rawName, playlistId)
  if (!checked.ok) return { ok: false, playlists: list, error: checked.error }
  return {
    ok: true,
    playlists: list.map(item => (item.id === playlistId ? { ...item, name: checked.name } : item)),
    error: '',
  }
}

export function deletePlaylist(playlists, playlistId) {
  const list = Array.isArray(playlists) ? playlists : []
  // 拒绝删除保留编号，保持原列表引用。
  if (isBuiltinPlaylistId(playlistId)) return list
  return list.filter(item => item.id !== playlistId)
}

export function setSongPlaylists(playlists, songId, targetPlaylistIds, validSongIds = null) {
  const list = Array.isArray(playlists) ? playlists : []
  if (typeof songId !== 'string' || !songId) return list
  const allowedSongs = validSongIds == null ? null : (validSongIds instanceof Set ? validSongIds : new Set(validSongIds))
  if (allowedSongs && !allowedSongs.has(songId)) return list
  const targetSet = new Set(Array.isArray(targetPlaylistIds) ? targetPlaylistIds : [])
  return list.map(playlist => {
    const cleanIds = normalizeSongIdList(playlist.songIds, allowedSongs)
    const shouldContain = targetSet.has(playlist.id)
    const hasSong = cleanIds.includes(songId)
    // 原追加顺序：if (shouldContain && !hasSong) return { ...playlist, songIds: [...cleanIds, songId] }
    if (shouldContain && !hasSong) return { ...playlist, songIds: [songId, ...cleanIds] } // 新歌置顶，封面字段保持不变。
    if (!shouldContain && hasSong) return { ...playlist, songIds: cleanIds.filter(id => id !== songId) }
    if (cleanIds.length !== playlist.songIds.length) return { ...playlist, songIds: cleanIds }
    return playlist
  })
}

export function setPlaylistSongs(playlists, playlistId, targetSongIds, validSongIds = null) {
  const list = Array.isArray(playlists) ? playlists : []
  const nextIds = normalizeSongIdList(targetSongIds, validSongIds)
  // 原直接覆盖：return list.map(playlist => (playlist.id === playlistId ? { ...playlist, songIds: nextIds } : playlist))
  return list.map(playlist => {
    if (playlist.id !== playlistId) return playlist
    const previous = normalizeSongIdList(playlist.songIds, validSongIds)
    const previousSet = new Set(previous), selected = new Set(nextIds)
    // 新增歌曲按本次输入顺序置顶，旧歌保留原有相对顺序。
    return { ...playlist, songIds: [...nextIds.filter(id => !previousSet.has(id)), ...previous.filter(id => selected.has(id))] }
  })
}

// 原签名不含 options；省略封面字段表示保留，显式空串表示恢复自动封面。
export function updatePlaylistDetails(playlists, playlistId, rawName, targetSongIds, validSongIds = null, options = {}) {
  const renamed = renamePlaylist(playlists, playlistId, rawName)
  if (!renamed.ok) return renamed
  return {
    ok: true,
    // 原更新仅处理歌曲：playlists: setPlaylistSongs(renamed.playlists, playlistId, targetSongIds, validSongIds),
    playlists: setPlaylistSongs(renamed.playlists, playlistId, targetSongIds, validSongIds).map(playlist => (
      playlist.id === playlistId && Object.prototype.hasOwnProperty.call(options, 'customCoverUrl')
        ? { ...playlist, customCoverUrl: normalizePlaylistCoverUrl(options.customCoverUrl) } : playlist
    )),
    error: '',
  }
}

export function pruneDeletedSongFromPlaylists(playlists, songId) {
  const list = Array.isArray(playlists) ? playlists : []
  let changed = false
  const next = list.map(playlist => {
    if (!playlist.songIds.includes(songId)) return playlist
    changed = true
    return { ...playlist, songIds: playlist.songIds.filter(id => id !== songId) }
  })
  return changed ? next : list
}

export function countPlaylistSongs(playlist, validSongIds) {
  if (!playlist || !Array.isArray(playlist.songIds)) return 0
  const allowed = validSongIds instanceof Set ? validSongIds : new Set(validSongIds || [])
  let count = 0
  const seen = new Set()
  for (const id of playlist.songIds) {
    if (allowed.has(id) && !seen.has(id)) {
      seen.add(id)
      count++
    }
  }
  return count
}

export function countLearnedLines(song, learnedBySong = {}) {
  const lines = Array.isArray(song?.lines) ? song.lines : []
  const learned = Array.isArray(learnedBySong?.[song?.id]) ? learnedBySong[song.id] : []
  if (!lines.length || !learned.length) return 0
  const validLineIds = new Set(lines.map(line => line.id))
  const uniqueLearned = new Set()
  for (const lineId of learned) {
    if (validLineIds.has(lineId)) uniqueLearned.add(lineId)
  }
  return uniqueLearned.size
}

// 只统计当前歌词中有效且不重复的掌握记录，过期行号和历史播放均不影响分类。
export function buildBuiltinPlaylists(songs = [], learnedBySong = {}) {
  const groups = BUILTIN_PLAYLISTS.map(playlist => ({ ...playlist, songs: [] }))
  const [mastered, learning, unstarted] = groups
  for (const song of songs) {
    const total = Array.isArray(song.lines) ? song.lines.length : 0
    const learned = countLearnedLines(song, learnedBySong)
    // 每首歌只入一组，零句歌词也归入未开始。
    if (total > 0 && learned === total) mastered.songs.push(song)
    else if (learned > 0 && learned < total) learning.songs.push(song)
    else unstarted.songs.push(song)
  }
  return groups
}

export function effectiveCreatedAt(song) {
  return typeof song?.createdAt === 'number' && Number.isFinite(song.createdAt) ? song.createdAt : null
}

function compareTextAndId(left, right) {
  return textCollator.compare(String(left?.title || ''), String(right?.title || ''))
    || String(left?.id || '').localeCompare(String(right?.id || ''))
}

function compareImported(left, right, direction) {
  const leftTime = effectiveCreatedAt(left)
  const rightTime = effectiveCreatedAt(right)
  if (leftTime !== null && rightTime !== null && leftTime !== rightTime) {
    return direction === 'asc' ? leftTime - rightTime : rightTime - leftTime
  }
  if (leftTime !== null && rightTime === null) return -1
  if (leftTime === null && rightTime !== null) return 1
  return compareTextAndId(left, right)
}

export function readLibrarySort(storage) {
  try {
    const saved = storage.getItem(LIBRARY_SORT_STORAGE_KEY)
    if (VALID_SORTS.has(saved)) return saved
  } catch { /* 存储不可用时回退默认排序。 */ }
  return 'imported-desc'
}

export function saveLibrarySort(storage, sort) {
  if (!VALID_SORTS.has(sort)) return false
  try {
    storage.setItem(LIBRARY_SORT_STORAGE_KEY, sort)
    return true
  } catch {
    return false
  }
}

export function resolveLibraryTab(tab, playlists = []) {
  if (tab === 'all' || tab === 'recent' || tab === 'mastered') return tab
  if (typeof tab === 'string' && tab.startsWith('playlist:')) {
    const id = tab.slice('playlist:'.length)
    if ((Array.isArray(playlists) ? playlists : []).some(playlist => playlist.id === id)) return tab
  }
  return 'all'
}

export function filterAndSortLibrarySongs(songs, options = {}) {
  const list = Array.isArray(songs) ? songs : []
  const playlists = Array.isArray(options.playlists) ? options.playlists : []
  const recentSongIds = Array.isArray(options.recentSongIds) ? options.recentSongIds : []
  const learnedBySong = options.learnedBySong || {}
  const activeTab = resolveLibraryTab(options.tab || 'all', playlists)
  const sort = VALID_SORTS.has(options.sort) ? options.sort : 'imported-desc'
  const query = normalizeSongSearch(options.search || '')

  const recentIndex = new Map()
  recentSongIds.forEach((id, index) => {
    if (typeof id === 'string' && id && !recentIndex.has(id)) recentIndex.set(id, index)
  })

  let playlistSongSet = null
  if (activeTab.startsWith('playlist:')) {
    const playlistId = activeTab.slice('playlist:'.length)
    const playlist = playlists.find(item => item.id === playlistId)
    playlistSongSet = new Set(playlist?.songIds || [])
  }

  const filtered = list.filter(song => {
    if (activeTab === 'mastered') {
      const total = Array.isArray(song.lines) ? song.lines.length : 0
      if (!total || countLearnedLines(song, learnedBySong) !== total) return false
    } else if (activeTab === 'recent') {
      const total = Array.isArray(song.lines) ? song.lines.length : 0
      const learned = countLearnedLines(song, learnedBySong)
      const inRecent = recentIndex.has(song.id)
      const inProgress = learned > 0 && learned < total
      if (!inRecent && !inProgress) return false
    } else if (playlistSongSet) {
      if (!playlistSongSet.has(song.id)) return false
    }
    if (query && !normalizeSongSearch(`${song.title || ''}${song.artist || ''}`).includes(query)) return false
    return true
  })

  return [...filtered].sort((left, right) => {
    if (sort === 'imported-asc') return compareImported(left, right, 'asc')
    if (sort === 'recent') {
      const leftRank = recentIndex.has(left.id) ? recentIndex.get(left.id) : Number.POSITIVE_INFINITY
      const rightRank = recentIndex.has(right.id) ? recentIndex.get(right.id) : Number.POSITIVE_INFINITY
      if (leftRank !== rightRank) return leftRank - rightRank
      return compareImported(left, right, 'desc')
    }
    if (sort === 'artist') {
      const leftArtist = typeof left.artist === 'string' ? left.artist.trim() : ''
      const rightArtist = typeof right.artist === 'string' ? right.artist.trim() : ''
      if (leftArtist && !rightArtist) return -1
      if (!leftArtist && rightArtist) return 1
      if (leftArtist && rightArtist) {
        const cmp = textCollator.compare(leftArtist, rightArtist)
        if (cmp !== 0) return cmp
      }
      return compareTextAndId(left, right)
    }
    return compareImported(left, right, 'desc')
  })
}
