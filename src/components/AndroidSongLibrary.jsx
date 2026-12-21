import { createPortal } from 'react-dom'
// 安卓2.0界面整合，旧实现注释对照见android-ui/legacy。
import { useEffect, useMemo, useRef, useState } from 'react'
// 原导入图标 Upload 向上；改用 Download 向下，保留上传类操作的原图标。
import { ArrowUpDown, BookOpenCheck, Check, Download, FolderPlus, Grid2X2, List, ListMusic, MoreVertical, Plus, Search, SlidersHorizontal, Trash2, X } from 'lucide-react'
import useModalScrollLock from '../lib/useModalScrollLock'
import { ArrowLeft, AudioLines, CircleCheck, Heart } from 'lucide-react'
import {
  LIBRARY_SORT_OPTIONS,
  MAX_PLAYLISTS,
  MAX_PLAYLIST_NAME_LENGTH,
  // 自动歌单只限定详情页的检索范围，不进入自定义歌单编辑器。
  buildBuiltinPlaylists,
  isBuiltinPlaylistId,
  countLearnedLines,
  countPlaylistSongs,
  // 封面预览与保存共用数据层规则。
  COLLECTION_COVER_KEY,
  compressPlaylistCover,
  normalizePlaylistCoverUrl,
  resolvePlaylistCover,
  setPlaylistSongs,
  filterAndSortLibrarySongs,
  normalizeSongSearch,
  readLibrarySort,
  resolveLibraryTab,
  saveLibrarySort,
  validatePlaylistName,
} from '../lib/songLibrary'

const VIEW_KEY = 'uta-android-library-view-v1'

function readView() {
  // 旧版未选时默认 grid。新用户优先看紧凑列表，已选择网格的用户仍按原偏好显示。
  // try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid' } catch { return 'grid' }
  try { return localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list' } catch { return 'list' }
}

function sortLabel(sortId) {
  return LIBRARY_SORT_OPTIONS.find(option => option.id === sortId)?.label || '最近导入'
}

function statusSuffix(song) {
  if (song.cloudPending) return ' · 待下载'
  if (song.lyricsOnly) return ' · 仅歌词'
  return ''
}

// 统一封面用于头部、缩略图和预览；图片加载失败仍显示名称首字。
export function PlaylistCover({ playlist, songs, artworkFor, small = false }) {
  const { url, initial } = resolvePlaylistCover(playlist, songs, artworkFor)
  return <span className={`android-playlist-cover ${small ? 'small' : ''}`} role="img" aria-label={`${playlist.name || '歌单'}的封面`}>
    {/* 原占位 {initial}。全库没有有效图片时沿用爱心，普通歌单继续显示首字。 */}
    <span aria-hidden="true">{playlist.isCollection ? <Heart size={small ? 23 : 32} fill="currentColor" /> : initial}</span>
    {url && <img key={url} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true }} />}
  </span>
}

// 安卓歌曲库独立呈现，封面、歌名、歌手和学习进度共用长按操作菜单；支持内置标签、自定义歌单与排序。
export default function AndroidSongLibrary({
  songs,
  total,
  songsReady = true,
  suspended = false,
  search,
  onSearch,
  onImport,
  artworkFor,
  learnedBySong = {},
  recentSongIds = [],
  playlists = [],
  onCreatePlaylist,
  onDeletePlaylist,
  onUpdateSongPlaylists,
  onUpdatePlaylistSongs,
  onOpen,
  onDelete,
  onEdit,
  deletingSongId,
  activeSongId,
  onBack,
  renderMine, // 我的页复用排序结果、歌曲操作和歌单编辑器。
  selectionMode = false,
  initialTab = 'all', // 可指定初始分类，SSR 与选歌页共用同一分类解析。
}) {
  const [view, setView] = useState(readView)
  // 原初始分类固定 all；默认行为保持一致。
  // 原 const [selectedTab, setSelectedTab] = useState(initialTab)
  // 内置详情只在自己的范围内查询全部歌曲，不额外注册普通歌曲库标签。
  const mineId = renderMine && typeof initialTab === 'string' && initialTab.startsWith('playlist:') ? initialTab.slice('playlist:'.length) : ''
  const builtinId = isBuiltinPlaylistId(mineId) ? mineId : null
  const [selectedTab, setSelectedTab] = useState(builtinId ? 'all' : initialTab)
  // 原 readLibrarySort(localStorage) 在浏览器禁止读取存储对象时可能抛错。
  const [regularSort, setRegularSort] = useState(() => {
    try { return readLibrarySort(localStorage) } catch { return 'imported-desc' }
  })
  const [recentTabSortOverride, setRecentTabSortOverride] = useState(null)

  const [menuSong, setMenuSong] = useState(null)
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  const [songPlaylistsTarget, setSongPlaylistsTarget] = useState(null)
  const [songPlaylistDraft, setSongPlaylistDraft] = useState([])
  const [inlineNewName, setInlineNewName] = useState('')
  const [inlineNewError, setInlineNewError] = useState('')

  const [playlistDialog, setPlaylistDialog] = useState(null) // { mode: 'create' } | { mode: 'manage', playlistId }
  // 全库只编辑封面，和普通歌单共享选图、压缩、取消和系统返回处理。
  const editingCollection = playlistDialog?.mode === 'collection'
  const [collectionCoverUrl, setCollectionCoverUrl] = useState(() => {
    if (!renderMine) return ''
    try { return normalizePlaylistCoverUrl(localStorage.getItem(COLLECTION_COVER_KEY)) }
    catch { return '' }
  })
  const [playlistNameDraft, setPlaylistNameDraft] = useState('')
  const [playlistSongsDraft, setPlaylistSongsDraft] = useState([])
  const [playlistSongSearch, setPlaylistSongSearch] = useState('')
  const [playlistDialogError, setPlaylistDialogError] = useState('')
  // 封面仅编辑草稿；代次防止关闭弹窗后的旧解码结果覆盖新草稿。
  const [playlistCoverDraft, setPlaylistCoverDraft] = useState('')
  const [coverError, setCoverError] = useState('')
  const [coverBusy, setCoverBusy] = useState(false)
  const coverRequest = useRef(0)
  const coverPending = useRef(false)
  const coverInput = useRef(null)
  useEffect(() => {
    coverPending.current = false
    setCoverBusy(false)
    return () => { coverRequest.current++; coverPending.current = false }
  }, [playlistDialog])
  const [confirmDeletePlaylist, setConfirmDeletePlaylist] = useState(null)

  const pressTimer = useRef(null)
  const longPressed = useRef(false)
  // 长按覆盖整张卡片，移动超出阈值就取消，避免上下滚动时误弹菜单。
  const pressStart = useRef(null)
  const pressGeneration = useRef(0)
  const tabRefs = useRef(new Map())
  const barRef = useRef(null)
  const deleteCancelRef = useRef(null)
  const validSongIdsRef = useRef(new Set())
  const hasOpenOverlayRef = useRef(false)
  const deletingSongIdRef = useRef('')
  const suspendedRef = useRef(false)

  const safePlaylists = useMemo(() => (Array.isArray(playlists) ? playlists : []), [playlists])
  const allSongs = useMemo(() => (Array.isArray(songs) ? songs : []), [songs])
  const validSongIds = useMemo(() => new Set(allSongs.map(song => song.id)), [allSongs])
  validSongIdsRef.current = validSongIds
  deletingSongIdRef.current = deletingSongId || ''
  suspendedRef.current = Boolean(suspended)
  const totalCount = typeof total === 'number' ? total : allSongs.length

  // 「我的」独立页按当前进度重算范围，搜索和四种排序沿用全库逻辑。
  const builtinPlaylist = useMemo(() => builtinId
    ? buildBuiltinPlaylists(allSongs, learnedBySong).find(list => list.id === builtinId)
    : null, [builtinId, allSongs, learnedBySong])
  const activeTab = useMemo(() => resolveLibraryTab(selectedTab, safePlaylists), [selectedTab, safePlaylists])
  const activePlaylist = useMemo(
    () => (activeTab.startsWith('playlist:') ? safePlaylists.find(item => item.id === activeTab.slice('playlist:'.length)) || null : null),
    [activeTab, safePlaylists]
  )

  useEffect(() => {
    if (selectedTab !== activeTab) setSelectedTab(activeTab)
  }, [selectedTab, activeTab])

  const effectiveSort = activeTab === 'recent' ? (recentTabSortOverride || 'recent') : regularSort

  // 原 const visibleSongs = useMemo(() => filterAndSortLibrarySongs(allSongs, {
  const scopeSongs = builtinPlaylist?.songs ?? allSongs
  const visibleSongs = useMemo(() => filterAndSortLibrarySongs(scopeSongs, {
    tab: activeTab,
    search,
    sort: effectiveSort,
    recentSongIds,
    learnedBySong,
    playlists: safePlaylists,
  // 原依赖首项 allSongs 改为搜索前的分类歌曲，进度变更后立即刷新。
  }), [scopeSongs, activeTab, search, effectiveSort, recentSongIds, learnedBySong, safePlaylists])

  const dialogSongs = useMemo(() => {
    const query = normalizeSongSearch(playlistSongSearch)
    if (!query) return allSongs
    return allSongs.filter(song => normalizeSongSearch(`${song.title || ''}${song.artist || ''}`).includes(query))
  }, [allSongs, playlistSongSearch])

  const hasOpenOverlay = Boolean(confirmDeletePlaylist || playlistDialog || songPlaylistsTarget || sortMenuOpen || menuSong)
  hasOpenOverlayRef.current = hasOpenOverlay
  useModalScrollLock(hasOpenOverlay)

  function endPress() {
    pressGeneration.current += 1
    window.clearTimeout(pressTimer.current)
    pressStart.current = null
  }

  useEffect(() => () => endPress(), [])
  // 歌曲列表变化、切后台、失焦或有上层弹窗时，立即取消挂起的长按手势，防止迟到菜单针对已删或错位歌曲弹出。
  useEffect(() => {
    endPress()
  }, [allSongs, activeTab, hasOpenOverlay, suspended])
  useEffect(() => {
    const cancelOnLeave = () => endPress()
    window.addEventListener('blur', cancelOnLeave)
    document.addEventListener('visibilitychange', cancelOnLeave)
    return () => {
      window.removeEventListener('blur', cancelOnLeave)
      document.removeEventListener('visibilitychange', cancelOnLeave)
    }
  }, [])
  // 菜单关闭后清除长按标记，下一次轻点可以正常打开歌曲。
  useEffect(() => { if (!menuSong) longPressed.current = false }, [menuSong])
  // 若当前打开菜单对应的歌曲被移除，自动关闭菜单。
  useEffect(() => {
    if (menuSong && !validSongIds.has(menuSong.id)) setMenuSong(null)
  }, [menuSong, validSongIds])

  // 只移动横向标签栏，防止 scrollIntoView 把整页一并滚动或遮住标题。
  useEffect(() => {
    const node = tabRefs.current.get(activeTab)
    // 原 node.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    if (!node?.parentElement) return
    const strip = node.parentElement
    const bounds = strip.getBoundingClientRect()
    const tab = node.getBoundingClientRect()
    if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left
    else if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right
  }, [activeTab])

  // 删除歌单确认框打开时自动聚焦安全取消按钮，避免回车误删。
  useEffect(() => {
    if (confirmDeletePlaylist) deleteCancelRef.current?.focus()
  }, [confirmDeletePlaylist])

  // 单一 capture 监听器按严格栈序每次仅关闭最顶层弹窗；当 App 顶层有更高弹窗（如云下载/删歌确认）时让出控制权。
  useEffect(() => {
    if (!hasOpenOverlay || suspended) return undefined
    const closeTopOverlay = (event) => {
      if (suspendedRef.current) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (confirmDeletePlaylist) { setConfirmDeletePlaylist(null); return }
      if (playlistDialog) { setPlaylistDialog(null); setPlaylistDialogError(''); return }
      if (songPlaylistsTarget) { setSongPlaylistsTarget(null); setInlineNewError(''); return }
      if (sortMenuOpen) { setSortMenuOpen(false); return }
      if (menuSong) { setMenuSong(null) }
    }
    const handleEscape = (event) => {
      if (event.key === 'Escape') closeTopOverlay(event)
    }
    window.addEventListener('uta:navigate-back', closeTopOverlay, true)
    window.addEventListener('keydown', handleEscape, true)
    return () => {
      window.removeEventListener('uta:navigate-back', closeTopOverlay, true)
      window.removeEventListener('keydown', handleEscape, true)
    }
  }, [hasOpenOverlay, suspended, confirmDeletePlaylist, playlistDialog, songPlaylistsTarget, sortMenuOpen, menuSong])

  function changeView(next) {
    setView(next)
    try { localStorage.setItem(VIEW_KEY, next) } catch { /* 存储不可用时仍可切换本次视图。 */ }
    setMenuSong(null)
  }

  // 歌曲库与选歌浮层各自滚动。切换条件时定位到本页的第一首。
  function showFirstResult() {
    const container = barRef.current?.closest('.android-main, .study-song-picker')
    if (container) container.scrollTop = 0
  }

  function selectTab(nextTab) {
    showFirstResult()
    // 重按当前分类保留临时排序。
    if (nextTab === activeTab) return
    setSelectedTab(nextTab)
    setRecentTabSortOverride(null)
    setSortMenuOpen(false)
    setMenuSong(null)
  }

  function selectSort(nextSort) {
    showFirstResult()
    if (activeTab === 'recent') {
      setRecentTabSortOverride(nextSort)
    } else {
      setRegularSort(nextSort)
      try { saveLibrarySort(localStorage, nextSort) } catch { /* 本次排序仍然有效。 */ }
    }
    setSortMenuOpen(false)
  }

  // 原参数仅song；记录本次手势起点与代次用于区分长按、滑动和并发状态切换。
  function beginPress(song, event) {
    if (event.button !== 0 || !event.isPrimary) return
    if (deletingSongIdRef.current === song.id || hasOpenOverlayRef.current || suspendedRef.current) return
    pressStart.current = { x: event.clientX, y: event.clientY }
    longPressed.current = false
    const token = ++pressGeneration.current
    window.clearTimeout(pressTimer.current)
    pressTimer.current = window.setTimeout(() => {
      if (pressGeneration.current !== token) return
      if (!validSongIdsRef.current.has(song.id) || deletingSongIdRef.current === song.id) return
      if (hasOpenOverlayRef.current || suspendedRef.current) return
      longPressed.current = true
      setMenuSong(song)
    }, 500)
  }

  function movePress(event) { if (pressStart.current && Math.hypot(event.clientX - pressStart.current.x, event.clientY - pressStart.current.y) > 12) endPress() }

  function openSong(song) {
    // 原操作菜单只按 isLocal 判断可编辑；未下载的歌曲先下载，避免把占位歌词保存成原文。
    if (deletingSongId === song.id) return
    if (longPressed.current) { longPressed.current = false; return }
    endPress()
    setSortMenuOpen(false)
    setMenuSong(null)
    onOpen(song.id)
  }

  // 只修改草稿，取消或返回不影响当前显示的封面。
  function openCollectionCoverDialog() {
    setPlaylistCoverDraft(collectionCoverUrl)
    setCoverError('')
    setPlaylistDialog({ mode: 'collection' })
  }

  function openCreatePlaylistDialog() {
    if (selectionMode || !songsReady) return
    setMenuSong(null)
    setSortMenuOpen(false)
    setPlaylistNameDraft('')
    setPlaylistCoverDraft('') // 新歌单默认使用自动封面。
    setCoverError('')
    setPlaylistSongsDraft([])
    setPlaylistSongSearch('')
    setPlaylistDialogError(safePlaylists.length >= MAX_PLAYLISTS ? `最多只能创建 ${MAX_PLAYLISTS} 个歌单。` : '')
    setPlaylistDialog({ mode: 'create' })
  }

  function openManagePlaylistDialog(playlist) {
    if (selectionMode || !songsReady || !playlist) return
    // 自动歌单没有可编辑的成员或封面。
    if (isBuiltinPlaylistId(playlist.id)) return
    setMenuSong(null)
    setSortMenuOpen(false)
    setPlaylistNameDraft(playlist.name)
    setPlaylistCoverDraft(normalizePlaylistCoverUrl(playlist.customCoverUrl)) // 保留当前自定义封面。
    setCoverError('')
    setPlaylistSongsDraft(playlist.songIds.filter(id => validSongIds.has(id)))
    setPlaylistSongSearch('')
    setPlaylistDialogError('')
    setPlaylistDialog({ mode: 'manage', playlistId: playlist.id })
  }

  function openSongPlaylistsDialog(song) {
    if (selectionMode || !songsReady || !song) return
    setMenuSong(null)
    setSortMenuOpen(false)
    setSongPlaylistsTarget(song)
    setSongPlaylistDraft(safePlaylists.filter(playlist => playlist.songIds.includes(song.id)).map(playlist => playlist.id))
    setInlineNewName('')
    setInlineNewError('')
  }

  // 选择与压缩不写存储，失败仅在弹窗中提示。
  async function choosePlaylistCover(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const request = ++coverRequest.current
    coverPending.current = true
    setCoverBusy(true)
    setCoverError('')
    try {
      const cover = await compressPlaylistCover(file)
      if (request === coverRequest.current) setPlaylistCoverDraft(cover)
    } catch (error) {
      if (request === coverRequest.current) setCoverError(error?.message || '图片处理失败，请重试。')
    } finally {
      if (request === coverRequest.current) { coverPending.current = false; setCoverBusy(false) }
    }
  }

  function restoreDefaultCover() {
    coverRequest.current++ // 恢复默认后，旧的异步结果不再生效。
    coverPending.current = false
    setCoverBusy(false)
    setCoverError('')
    setPlaylistCoverDraft('')
  }

  function toggleDraftSong(songId) {
    setPlaylistSongsDraft(previous => (previous.includes(songId) ? previous.filter(id => id !== songId) : [...previous, songId]))
  }

  function toggleSongPlaylistSelection(playlistId) {
    setSongPlaylistDraft(previous => (previous.includes(playlistId) ? previous.filter(id => id !== playlistId) : [...previous, playlistId]))
  }

  function submitPlaylistDialog(event) {
    event.preventDefault()
    // 原判断仅检查弹窗；压缩完成前禁止提交草稿。
    if (!playlistDialog || coverPending.current) return
    // 保存成功才更新缩略图。恢复默认时移除本机覆盖值，之后随新导入歌曲变化。
    if (editingCollection) {
      try {
        if (playlistCoverDraft) localStorage.setItem(COLLECTION_COVER_KEY, playlistCoverDraft)
        else localStorage.removeItem(COLLECTION_COVER_KEY)
      } catch {
        setCoverError('封面未保存，请检查本机存储空间后重试。')
        return
      }
      setCollectionCoverUrl(playlistCoverDraft)
      setPlaylistDialog(null)
      return
    }
    if (playlistDialog.mode === 'create') {
      if (safePlaylists.length >= MAX_PLAYLISTS) {
        setPlaylistDialogError(`最多只能创建 ${MAX_PLAYLISTS} 个歌单。`)
        return
      }
      const checked = validatePlaylistName(safePlaylists, playlistNameDraft)
      if (!checked.ok) { setPlaylistDialogError(checked.error); return }
      // 原回调只传名称与歌曲；封面随同一操作保存。
      const result = onCreatePlaylist?.(checked.name, playlistSongsDraft, playlistCoverDraft)
      if (!result?.ok) { setPlaylistDialogError(result?.error || '创建歌单失败，请重试。'); return }
      setPlaylistDialog(null)
      setPlaylistDialogError('')
      // 新歌单与之前的搜索无关，避免刚勾选的歌被旧关键字挡住。
      // 原 if (result.playlist?.id) 在我的页也会筛掉新歌单外的歌曲，导致收藏和统计不完整。
      if (!renderMine && result.playlist?.id) {
        if (search) onSearch('')
        selectTab(`playlist:${result.playlist.id}`)
      }
      return
    }
    const targetId = playlistDialog.playlistId
    const checked = validatePlaylistName(safePlaylists, playlistNameDraft, targetId)
    if (!checked.ok) { setPlaylistDialogError(checked.error); return }
    // 原回调只传名称与歌曲；空封面显式恢复默认。
    const result = onUpdatePlaylistSongs?.(targetId, checked.name, playlistSongsDraft, playlistCoverDraft)
    if (!result?.ok) { setPlaylistDialogError(result?.error || '保存歌单失败，请重试。'); return }
    setPlaylistDialog(null)
    setPlaylistDialogError('')
  }

  function handleInlineCreateAndSelect() {
    if (!songPlaylistsTarget) return
    if (safePlaylists.length >= MAX_PLAYLISTS) {
      setInlineNewError(`最多只能创建 ${MAX_PLAYLISTS} 个歌单。`)
      return
    }
    const checked = validatePlaylistName(safePlaylists, inlineNewName)
    if (!checked.ok) { setInlineNewError(checked.error); return }
    const result = onCreatePlaylist?.(checked.name, [songPlaylistsTarget.id])
    if (!result?.ok) { setInlineNewError(result?.error || '创建歌单失败，请重试。'); return }
    if (result.playlist?.id) {
      setSongPlaylistDraft(previous => (previous.includes(result.playlist.id) ? previous : [...previous, result.playlist.id]))
    }
    setInlineNewName('')
    setInlineNewError('')
  }

  function submitSongPlaylists(event) {
    event.preventDefault()
    if (!songPlaylistsTarget) return
    const result = onUpdateSongPlaylists?.(songPlaylistsTarget.id, songPlaylistDraft)
    if (result && result.ok === false) {
      setInlineNewError(result.error || '保存失败，请重试。')
      return
    }
    setSongPlaylistsTarget(null)
    setInlineNewError('')
  }

  function confirmRemovePlaylist() {
    if (!confirmDeletePlaylist) return
    const deletingId = confirmDeletePlaylist.id
    const result = onDeletePlaylist?.(deletingId)
    if (result && result.ok === false) {
      setConfirmDeletePlaylist(null)
      return
    }
    setConfirmDeletePlaylist(null)
    setPlaylistDialog(null)
    setPlaylistDialogError('')
    if (activeTab === `playlist:${deletingId}`) selectTab('all')
  }

  // 旧标题另起一行显示“当前显示 … / … 首”。把命中数并到标题，空格搜索与数据层保持一致。
  const hasQuery = Boolean(normalizeSongSearch(search))
  const isFiltered = hasQuery || activeTab !== 'all'
  const headingSummary = isFiltered ? `${visibleSongs.length}/${totalCount} 首` : `${totalCount} 首`

  const manageTargetPlaylist = playlistDialog?.mode === 'manage'
    ? safePlaylists.find(item => item.id === playlistDialog.playlistId) || null
    : null

  // 预览顺序与批量保存一致，新歌置顶后立即更新自动封面。
  // 这里只构造预览参数，不创建可改名或删除的歌单。
  // 原 const previewPlaylist = {
  const previewPlaylist = editingCollection ? {
    isCollection: true, name: '我的收藏', customCoverUrl: playlistCoverDraft,
  } : {
    name: playlistNameDraft,
    customCoverUrl: playlistCoverDraft,
    songIds: manageTargetPlaylist
      ? setPlaylistSongs([manageTargetPlaylist], manageTargetPlaylist.id, playlistSongsDraft, validSongIds)[0].songIds
      : playlistSongsDraft,
  }

  // 原 return <section className="android-library" aria-labelledby="library-title"> 改为共享弹层。
  // 详情页只复用筛选结果和操作，不渲染旧歌曲库的分类条。
  const content = renderMine ? renderMine({
    visibleSongs, openSong, setMenuSong, openCreatePlaylistDialog, openManagePlaylistDialog,
    collectionCoverUrl, openCollectionCoverDialog,
    builtinPlaylist, // 与可编辑的 activePlaylist 分开传递。
    activePlaylist, sortName:sortLabel(effectiveSort), openSort:()=>setSortMenuOpen(true),
    beginPress, movePress, endPress,
  }) : <>
    {/* 旧版返回、标题、双视图开关和导入各自占位，下面将其合并到导航栏。
    {onBack && !selectionMode && <button type="button" className="demo-library-back" onClick={onBack} aria-label="返回上一页"><span aria-hidden="true">‹</span>返回</button>}
    <header className="android-library-heading">
      <div><span className="android-library-kicker">我的音乐</span><h1 id="library-title">{selectionMode ? '选择歌曲' : '歌曲库'}</h1><p>{headingSummary}</p></div>
      <div className="android-library-view" role="group" aria-label="歌曲展示样式">
        <button type="button" className={view === 'grid' ? 'selected' : ''} onClick={() => changeView('grid')} aria-label="图标展示" aria-pressed={view === 'grid'} title="图标展示"><Grid2X2 size={19} /></button>
        <button type="button" className={view === 'list' ? 'selected' : ''} onClick={() => changeView('list')} aria-label="列表展示" aria-pressed={view === 'list'} title="列表展示"><List size={21} /></button>
      </div>
    </header>

    <div className="android-library-tools">
      <label className="android-library-search"><Search size={18} /><input id="library-search" type="search" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="搜索歌曲或歌手" aria-label="搜索歌曲或歌手" />{search && <button type="button" onClick={() => onSearch('')} aria-label="清除搜索"><X size={16} /></button>}</label>
      {!selectionMode && <button className="android-library-import" type="button" onClick={onImport} aria-label="导入歌曲"><Download size={20} /><span>导入</span></button>}
    </div>

    */}
    <div ref={barRef} className="library-topbar">
      <header className="android-library-heading">
        {onBack && <button type="button" className="demo-library-back" onClick={onBack} aria-label={selectionMode ? '返回当前练习' : '返回上一页'}><ArrowLeft size={23} /></button>}
        <h1 id="library-title">{selectionMode ? '选择歌曲' : '歌曲库'}</h1>
        <span className="library-result-count" role="status">{headingSummary}</span>
        {!selectionMode && <button className="android-library-import" type="button" onClick={onImport} aria-label="导入歌曲"><Download size={19} /><span>导入</span></button>}
        <button type="button" className="library-change-view" onClick={() => changeView(view === 'grid' ? 'list' : 'grid')} aria-label={view === 'grid' ? '列表展示' : '图标展示'}>
          {view === 'grid' ? <List size={22} /> : <Grid2X2 size={19} />}
        </button>
      </header>
    <div className="android-library-tabs-row">
      <div className="android-library-tabs" role="tablist" aria-label="歌曲分类与歌单">
        {[
          { id: 'all', label: '全部' },
          { id: 'recent', label: '最近学习' },
          { id: 'mastered', label: '已掌握' },
          ...safePlaylists.map(playlist => ({
            id: `playlist:${playlist.id}`,
            label: playlist.name,
            count: countPlaylistSongs(playlist, validSongIds),
          })),
        ].map(tab => {
          const selected = activeTab === tab.id
          return <button
            key={tab.id}
            ref={node => { if (node) tabRefs.current.set(tab.id, node); else tabRefs.current.delete(tab.id) }}
            type="button"
            role="tab"
            aria-selected={selected}
            className={`android-library-tab ${selected ? 'selected' : ''}`}
            onClick={() => selectTab(tab.id)}
          >
            <span className="android-library-tab-label">{tab.label}</span>
            {typeof tab.count === 'number' && <span className="android-library-tab-count">{tab.count}</span>}
          </button>
        })}
      </div>
      {!selectionMode && <button
        type="button"
        className="android-library-add-playlist"
        disabled={!songsReady}
        onClick={openCreatePlaylistDialog}
        aria-label="新建歌单"
        title={!songsReady ? '歌曲库加载中' : safePlaylists.length >= MAX_PLAYLISTS ? `最多创建 ${MAX_PLAYLISTS} 个歌单` : '新建歌单'}
      ><Plus size={21} /><span>新建歌单</span></button>}
    </div>

    <div className="android-library-controls">
      {/* 搜索仅作用于当前分类，保留原输入框 ID 供其他入口自动聚焦。 */}
      <label className="android-library-search">
        <Search size={17} />
        <input id="library-search" type="search" value={search} onChange={event => {
          // 滚到列表中部后直接搜索，仍从第一首匹配项开始展示。
          showFirstResult()
          onSearch(event.target.value)
        }} placeholder="搜索歌曲或歌手" aria-label="搜索歌曲或歌手" />
        {search && <button type="button" onClick={() => { showFirstResult(); onSearch('') }} aria-label="清除搜索"><X size={17} /></button>}
      </label>
      <button
        type="button"
        className="android-library-sort-trigger"
        aria-label={`排序：${sortLabel(effectiveSort)}`}
        onClick={() => setSortMenuOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={sortMenuOpen}
      >
        <ArrowUpDown size={17} />
        <span>{sortLabel(effectiveSort)}</span>
      </button>
      {/* 原次级行的管理入口移入下方头部卡片，保留原代码对照。
      {!selectionMode && activePlaylist && <button
        type="button"
        className="android-library-manage-playlist"
        disabled={!songsReady}
        onClick={() => openManagePlaylistDialog(activePlaylist)}
      >
        <SlidersHorizontal size={15} />
        <span>{songsReady ? '管理歌单' : '歌曲加载中'}</span>
      </button>}
      */}
    </div>

    </div>
    {/* 选歌弹层共用封面与有效歌曲数，只读展示。 */}
    {activePlaylist && <section className="android-playlist-header" aria-label="歌单信息">
      <PlaylistCover playlist={activePlaylist} songs={allSongs} artworkFor={artworkFor} />
      <div className="android-playlist-info"><h2>{activePlaylist.name}</h2><p>{countPlaylistSongs(activePlaylist, validSongIds)} 首歌曲</p></div>
      {!selectionMode && <button type="button" className="android-library-manage-playlist" disabled={!songsReady} onClick={() => openManagePlaylistDialog(activePlaylist)}><SlidersHorizontal size={15} /><span>管理歌单</span></button>}
    </section>}

    {visibleSongs.length ? <div className={`android-library-songs ${view}`}>
      {visibleSongs.map((song) => {
        const artwork = artworkFor(song)
        const learned = countLearnedLines(song, learnedBySong)
        const current = song.id === activeSongId
        const complete = learned > 0 && learned === song.lines.length
        // 未下载歌曲仍显示封面、名称和进度，暗色封面提示需要按首下载。
        return <article className={`android-library-song ${song.cloudPending ? 'cloud-pending' : ''} ${song.id === activeSongId ? 'current' : ''}`} key={song.id}>
          {/* 长按从封面扩大到整个主按钮；选歌弹层保持轻点选歌，不弹编辑菜单。 */}
          <button className="android-library-song-main" type="button" disabled={deletingSongId === song.id} onPointerDown={!selectionMode ? event => beginPress(song, event) : undefined} onPointerMove={movePress} onPointerUp={endPress} onPointerCancel={endPress} onPointerLeave={endPress} onContextMenu={event => { event.preventDefault(); if (!selectionMode && deletingSongId !== song.id) { endPress(); longPressed.current = true; setMenuSong(song) } }} onClick={() => openSong(song)} aria-current={current ? 'true' : undefined} aria-label={`学习 ${song.title}，${song.artist || '未知歌手'}${statusSuffix(song)}，已掌握 ${learned} / ${song.lines.length} 句`}>
            <span className="android-library-cover"><span aria-hidden="true">{song.title.slice(0, 2)}</span>{artwork?.artworkUrl && <img src={artwork.artworkUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.hidden = true }} />}</span>
            {/* 原列表只显示歌手和音频状态，掌握句数仅在网格显示。两种视图现在共用完整信息。 */}
            <span className="android-library-song-copy">
              <strong>{current && <AudioLines size={16} aria-label="当前歌曲" />}{song.title}</strong>
              <span className="library-track-meta">
                <small>{song.artist || '未知歌手'}</small>
                {(song.cloudPending || song.lyricsOnly) && <span className="library-track-state">{song.cloudPending ? '待下载' : '仅歌词'}</span>}
                <span className={`android-library-progress${complete ? ' mastered' : ''}`}>
                  {complete ? <CircleCheck size={14} /> : <BookOpenCheck size={14} />}
                  {learned}/{song.lines.length}<span>句已掌握</span>
                </span>
              </span>
            </span>
          </button>
          {view === 'list' && !selectionMode && <button className="android-library-more" type="button" onClick={() => setMenuSong(song)} aria-label={`更多操作：${song.title}`} aria-haspopup="dialog"><MoreVertical size={20} /></button>}
        </article>
      })}
    </div> : <div className="android-library-empty">
      {totalCount === 0 ? <>
        <BookOpenCheck size={28} />
        <p>歌曲库还是空的</p>
        <span>导入歌曲后，就可以从这里开始学习</span>
        {!selectionMode && <button type="button" onClick={onImport}>导入歌曲</button>}
      </> : hasQuery ? <>
        <Search size={28} />
        <p>{activeTab === 'all' ? '没有找到这首歌' : '当前分类下没有找到这首歌'}</p>
        <span>换个歌名或歌手试试</span>
        <div className="android-library-empty-actions">
          <button type="button" onClick={() => onSearch('')}>清除搜索</button>
          {activeTab !== 'all' && <button type="button" className="secondary" onClick={() => selectTab('all')}>在全部歌曲中查找</button>}
        </div>
      </> : activeTab === 'recent' ? <>
        <BookOpenCheck size={28} />
        <p>还没有最近学习的歌曲</p>
        <span>打开歌曲学习或标记掌握后，会出现在这里</span>
        <button type="button" onClick={() => selectTab('all')}>查看全部歌曲</button>
      </> : activeTab === 'mastered' ? <>
        <BookOpenCheck size={28} />
        <p>还没有全部掌握的歌曲</p>
        <span>把一首歌的全部歌词标为已掌握后，会显示在这里</span>
        <button type="button" onClick={() => selectTab('all')}>查看全部歌曲</button>
      </> : <>
        <ListMusic size={28} />
        <p>这个歌单还没有歌曲</p>
        <span>{selectionMode ? '请在歌曲库中往这个歌单添加歌曲' : '从歌曲库挑选歌曲收录到这里'}</span>
        {!selectionMode && activePlaylist && <button type="button" onClick={() => openManagePlaylistDialog(activePlaylist)}>添加歌曲</button>}
      </>}
    </div>}

  </>
  const overlays = <>
    {menuSong && !selectionMode && <div className="android-library-menu-backdrop" onClick={() => setMenuSong(null)}>
      <div className="android-library-menu" role="dialog" aria-modal="true" aria-label={`${menuSong.title}的操作`} onClick={(event) => event.stopPropagation()}>
        <div className="android-library-menu-handle" />
        <strong>{menuSong.title}</strong>
        <button type="button" disabled={!songsReady} onClick={() => openSongPlaylistsDialog(menuSong)}>{songsReady ? '加入歌单' : '歌曲加载中'}</button>
        <button type="button" disabled={!menuSong.isLocal || menuSong.cloudPending} onClick={() => { const song = menuSong; setMenuSong(null); onEdit?.(song) }}>{menuSong.cloudPending ? '请先下载歌曲' : menuSong.isLocal ? '编辑歌曲信息' : '此歌曲不可编辑'}</button>
        <button className="danger" type="button" disabled={!menuSong.isLocal || deletingSongId === menuSong.id} onClick={() => { const song = menuSong; setMenuSong(null); onDelete?.(song) }}>{menuSong.isLocal ? '删除歌曲' : '此歌曲不可删除'}</button>
        <button type="button" onClick={() => setMenuSong(null)}>取消</button>
      </div>
    </div>}

    {sortMenuOpen && <div className="android-library-menu-backdrop" onClick={() => setSortMenuOpen(false)}>
      <div className="android-library-menu android-library-sort-sheet" role="dialog" aria-modal="true" aria-label="选择排序方式" onClick={(event) => event.stopPropagation()}>
        <div className="android-library-menu-handle" />
        <strong>排序方式</strong>
        {LIBRARY_SORT_OPTIONS.map(option => {
          const active = effectiveSort === option.id
          return <button
            key={option.id}
            type="button"
            className={`android-library-sort-option ${active ? 'selected' : ''}`}
            aria-pressed={active}
            onClick={() => selectSort(option.id)}
          >
            <span>{option.label}</span>
            {active && <Check size={17} aria-hidden="true" />}
          </button>
        })}
        <button type="button" onClick={() => setSortMenuOpen(false)}>取消</button>
      </div>
    </div>}

    {songPlaylistsTarget && !selectionMode && <div className="android-library-modal-backdrop" onClick={() => { setSongPlaylistsTarget(null); setInlineNewError('') }}>
      <form className="android-library-modal" role="dialog" aria-modal="true" aria-labelledby="song-playlists-title" onClick={event => event.stopPropagation()} onSubmit={submitSongPlaylists}>
        <header className="android-library-modal-head">
          <div>
            <h2 id="song-playlists-title">加入歌单</h2>
            <p>{songPlaylistsTarget.title}</p>
          </div>
          <button type="button" onClick={() => { setSongPlaylistsTarget(null); setInlineNewError('') }} aria-label="关闭"><X size={20} /></button>
        </header>
        <div className="android-library-modal-scroll">
          {safePlaylists.length ? <div className="android-library-check-list">
            {safePlaylists.map(playlist => {
              const checked = songPlaylistDraft.includes(playlist.id)
              return <label key={playlist.id} className="android-library-check-item">
                <input type="checkbox" checked={checked} onChange={() => toggleSongPlaylistSelection(playlist.id)} />
                {/* 歌单选项左侧展示统一的小封面。 */}
                <PlaylistCover small playlist={playlist} songs={allSongs} artworkFor={artworkFor} />
                <span><strong>{playlist.name}</strong><small>{countPlaylistSongs(playlist, validSongIds)} 首歌曲</small></span>
              </label>
            })}
          </div> : <p className="android-library-modal-empty">还没有自定义歌单，先在下方新建一个吧。</p>}
          <div className="android-library-inline-create">
            <input
              type="text"
              maxLength={MAX_PLAYLIST_NAME_LENGTH}
              value={inlineNewName}
              onChange={event => { setInlineNewName(event.target.value); setInlineNewError('') }}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); handleInlineCreateAndSelect() } }}
              placeholder="新建歌单名称（例如：米津玄师）"
              aria-label="新建歌单名称"
            />
            <button type="button" disabled={safePlaylists.length >= MAX_PLAYLISTS} onClick={handleInlineCreateAndSelect}><FolderPlus size={16} /><span>新建并加入</span></button>
          </div>
          {inlineNewError && <p className="android-library-modal-error" role="alert">{inlineNewError}</p>}
        </div>
        <footer className="android-library-modal-actions">
          <button type="button" onClick={() => { setSongPlaylistsTarget(null); setInlineNewError('') }}>取消</button>
          <button type="submit" className="primary">保存</button>
        </footer>
      </form>
    </div>}

    {playlistDialog && !selectionMode && <div className="android-library-modal-backdrop" onClick={() => { setPlaylistDialog(null); setPlaylistDialogError('') }}>
      <form className="android-library-modal" role="dialog" aria-modal="true" aria-labelledby="playlist-dialog-title" onClick={event => event.stopPropagation()} onSubmit={submitPlaylistDialog}>
        <header className="android-library-modal-head">
          <div>
            {/* 收藏只提示自动封面规则，不展示自定义歌单的收录数量。 */}
            {editingCollection ? <>
              <h2 id="playlist-dialog-title">我的收藏封面</h2>
              <p>默认使用最近导入歌曲的封面</p>
            </> : <>
              <h2 id="playlist-dialog-title">{playlistDialog.mode === 'create' ? '新建歌单' : '管理歌单'}</h2>
              <p>已选 {playlistSongsDraft.filter(id => validSongIds.has(id)).length} 首歌曲</p>
            </>}
          </div>
          <button type="button" onClick={() => { setPlaylistDialog(null); setPlaylistDialogError('') }} aria-label="关闭"><X size={20} /></button>
        </header>
        <div className="android-library-modal-scroll">
          {/* 新建与管理共用封面草稿入口，选歌模式无法打开此编辑弹窗。 */}
          <div className="android-playlist-cover-editor" aria-busy={coverBusy}>
            <PlaylistCover playlist={previewPlaylist} songs={allSongs} artworkFor={artworkFor} />
            <div className="android-playlist-cover-actions">
              <input ref={coverInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif" hidden onChange={choosePlaylistCover} aria-label="选择歌单封面图片" />
              <button type="button" disabled={coverBusy} onClick={() => coverInput.current?.click()}>{coverBusy ? '正在处理图片…' : '选择封面'}</button>
              <button type="button" onClick={restoreDefaultCover}>恢复默认封面</button>
            </div>
          </div>
          {coverError && <p className="android-library-modal-error" role="alert">{coverError}</p>}
          {/* 全库成员随歌曲库自动更新，不能手工增删或改名。 */}
          {!editingCollection && <>
            <label className="android-library-field">
              <span>歌单名称（最多 {MAX_PLAYLIST_NAME_LENGTH} 字）</span>
              <input
                type="text"
                maxLength={MAX_PLAYLIST_NAME_LENGTH}
                value={playlistNameDraft}
                onChange={event => { setPlaylistNameDraft(event.target.value); setPlaylistDialogError('') }}
                placeholder="例如：米津玄师"
                autoFocus
              />
            </label>
            {playlistDialogError && <p className="android-library-modal-error" role="alert">{playlistDialogError}</p>}
            <div className="android-library-picker-section">
              <div className="android-library-picker-head">
                <span>收录歌曲（可多选，也可留空）</span>
                {allSongs.length > 0 && <label className="android-library-mini-search">
                  <Search size={14} />
                  <input
                    type="search"
                    value={playlistSongSearch}
                    onChange={event => setPlaylistSongSearch(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
                    placeholder="筛选歌名或歌手"
                    aria-label="筛选歌单可选歌曲"
                  />
                </label>}
              </div>
              {allSongs.length === 0 ? <p className="android-library-modal-empty">歌曲库还没有歌曲，可以先创建空歌单，之后再添加歌曲。</p>
                : dialogSongs.length === 0 ? <p className="android-library-modal-empty">没有找到匹配的歌曲。</p>
                  : <div className="android-library-check-list">
                    {dialogSongs.map(song => {
                      const checked = playlistSongsDraft.includes(song.id)
                      return <label key={song.id} className="android-library-check-item">
                        <input type="checkbox" checked={checked} onChange={() => toggleDraftSong(song.id)} />
                        <span><strong>{song.title}</strong><small>{song.artist || '未知歌手'}{statusSuffix(song)}</small></span>
                      </label>
                    })}
                  </div>}
            </div>
          </>}
        </div>
        <footer className="android-library-modal-actions">
          {playlistDialog.mode === 'manage' && manageTargetPlaylist && <button
            type="button"
            className="danger"
            onClick={() => setConfirmDeletePlaylist(manageTargetPlaylist)}
          ><Trash2 size={15} /><span>删除歌单</span></button>}
          <span className="android-library-modal-spacer" />
          <button type="button" onClick={() => { setPlaylistDialog(null); setPlaylistDialogError('') }}>取消</button>
          {/* 原禁用条件仅检查歌单数量；增加压缩进行中保护。 */}
          <button type="submit" className="primary" disabled={coverBusy || (playlistDialog.mode === 'create' && safePlaylists.length >= MAX_PLAYLISTS)}>{playlistDialog.mode === 'create' ? '创建' : '保存'}</button>
        </footer>
      </form>
    </div>}

    {confirmDeletePlaylist && !selectionMode && <div className="song-delete-backdrop" onClick={() => setConfirmDeletePlaylist(null)}>
      <section className="song-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="playlist-delete-title" aria-describedby="playlist-delete-desc" onClick={event => event.stopPropagation()}>
        <h2 id="playlist-delete-title">删除歌单</h2>
        <p id="playlist-delete-desc">确定删除歌单「{confirmDeletePlaylist.name}」吗？只会删除这个歌单分类，不会删除其中的歌曲和学习记录。</p>
        <div className="song-delete-actions">
          <button ref={deleteCancelRef} type="button" onClick={() => setConfirmDeletePlaylist(null)}>取消</button>
          <button type="button" className="danger" onClick={confirmRemovePlaylist}>删除歌单</button>
        </div>
      </section>
    </div>}
  </>
  // 主页滑动容器有 transform，弹层挂在外面以免随列表滚走。
  if (renderMine) return <>{content}{hasOpenOverlay && createPortal(overlays, document.body)}</>
  return <section className="android-library" aria-labelledby="library-title">{content}{overlays}</section>
}
