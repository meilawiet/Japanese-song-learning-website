import React, {useState} from 'react'
import {ArrowLeft, ChevronRight, CircleHelp, Settings, Pencil, History, Download, Cloud, Check, RefreshCw, Palette, Music2, MoreVertical, CirclePlay, ListMusic, Plus, Search, ArrowUpDown} from 'lucide-react'
import ProfilePanel from '../components/ProfilePanel'
import {PlaylistCover} from '../components/AndroidSongLibrary'
// 原 import {countLearnedLines, countPlaylistSongs} from '../lib/songLibrary'
import {buildBuiltinPlaylists, countLearnedLines, countPlaylistSongs} from '../lib/songLibrary'


import {readWebDavSettings} from '../lib/webDav.js'
import {readSyncState,syncIndicator,SYNC_EVENT} from '../lib/cloudSync.js'
// 原统计单独调用 countMasteredSongs，现与自动歌单共用一次分类。
import {STUDY_STATS_EVENT,formatStudyDays,formatStudyHours,readStudyStats} from '../lib/studyStats.js'

const emptyStudyStats={version:1,totalMs:0,days:[]}
let cachedStudyStatsRaw='',cachedStudyStats=emptyStudyStats
function subscribeStudyStats(listener){
  const events=[STUDY_STATS_EVENT,'storage']
  for(const name of events)window.addEventListener(name,listener)
  return ()=>{for(const name of events)window.removeEventListener(name,listener)}
}
function currentStudyStats(){
  const stats=readStudyStats()
  const raw=JSON.stringify(stats)
  if(raw!==cachedStudyStatsRaw){cachedStudyStatsRaw=raw;cachedStudyStats=stats}
  return cachedStudyStats
}

// 只让云朵按钮订阅本机同步状态，未配置时保留原图标。无障碍文本同步说明状态。
const syncLabels={idle:'',synced:'已同步',waiting:'等待同步',syncing:'正在同步',failed:'同步失败',review:'云端有变更待核对'}
function subscribeSync(listener){
  const events=[SYNC_EVENT,'uta:webdav-settings']
  for(const name of events)window.addEventListener(name,listener)
  return ()=>{for(const name of events)window.removeEventListener(name,listener)}
}
function currentSyncIcon(){
  const config=readWebDavSettings()
  return syncIndicator(config,readSyncState(config))
}
export function CloudShortcut({onClick}){
  const status=React.useSyncExternalStore(subscribeSync,currentSyncIcon,()=>'idle')
  const label=status==='idle'?'云同步':'云同步，'+syncLabels[status]
  return <button type="button" onClick={onClick} aria-label={label} title={label}>
    <span className="mine-sync-icon" data-status={status} aria-hidden="true">
      <Cloud/>
      {status!=='idle'&&<i>
        {status==='synced'&&<Check size={10} strokeWidth={3.5}/>}
        {status==='syncing'&&<RefreshCw size={11} strokeWidth={2.6}/>}
        {status==='failed'&&<span>!</span>}
      </i>}
    </span>云同步
  </button>
}

// 直接用歌曲库的真实封面和进度，未下载的歌曲仍走原下载确认流程。
function Cover({song,artworkFor}) {
  const url=artworkFor(song)?.artworkUrl
  return <span className="mine-cover">{url?<img loading="lazy" src={url} alt="" referrerPolicy="no-referrer"/>:<Music2/>}</span>
}

// 旧版全部歌曲和歌单跳转逻辑保留供对照。
// export default function AndroidMine({visibleSongs:songs,openSong,setMenuSong,openCreatePlaylistDialog,openManagePlaylistDialog,playlists,songsReady,words,level,learnedBySong,artworkFor,recent,onImport,onLibrary,onSettings,onHelp,onCloud,onHistory}) {
//   const [lists,setLists]=useState(false)
//   const ids=new Set(songs.map(s=>s.id))
//   const progress=songs.map(s=>countLearnedLines(s,learnedBySong))
//   const resume=recent && ids.has(recent.id) ? recent : null
//   // 原最近入口调用 onLibrary({tab:'recent'})，会混入未播放的学习记录。
//   const shortcuts=[['最近',History,onHistory],['导入歌曲',Download,onImport],['云同步',Cloud,onCloud],['外观',Palette,()=>onSettings('theme')]]
//   return <section className="uta-mine" aria-label="我的">
//     <div className="mine-scroll coast">
//       <header className="coast-head"><b>UTA</b><button aria-label="帮助" onClick={onHelp}><CircleHelp/></button><button aria-label="设置" onClick={()=>onSettings()}><Settings/></button></header>
//       <div className="mine-person">
//         <ProfilePanel/>
//         <button aria-label="编辑个人资料" onClick={()=>onSettings('profile')}><span>{level==='beginner'?'入门':level}</span><Pencil size={15}/></button>
//       </div>
//       <div className="mine-stats">{[['歌曲',songs.length],['已掌握句子',progress.reduce((a,b)=>a+b,0)],['熟词',words]].map(([label,count])=><div key={label}><strong>{count}</strong>{label}</div>)}</div>
//       <div className="mine-shortcuts">{shortcuts.map(([label,Icon,action])=><button key={label} onClick={action}><Icon/>{label}</button>)}</div>
//       {/* 两个主分类始终可见，完整库保留筛选、排序与网格视图。 */}
//       <div className="mine-tabs">
//         <button aria-pressed={!lists} onClick={()=>setLists(false)}>全部歌曲</button>
//         <button aria-pressed={lists} onClick={()=>setLists(true)}>我的歌单</button>
//         {lists?<button disabled={!songsReady} aria-label="新建歌单" onClick={openCreatePlaylistDialog}><Plus/></button>:<button aria-label="搜索和整理歌曲" onClick={()=>onLibrary()}><Search size={20}/></button>}
//       </div>
//       {lists ? playlists.map(list=><div className="mine-row" key={list.id}>
//         <button onClick={()=>onLibrary({tab:'playlist:'+list.id})}><PlaylistCover playlist={list} songs={songs} artworkFor={artworkFor} small/><span>{list.name}<small>{countPlaylistSongs(list,ids)} 首歌曲</small></span></button>
//         <button disabled={!songsReady} aria-label={'管理歌单：'+list.name} onClick={()=>openManagePlaylistDialog(list)}><MoreVertical size={19}/></button>
//       </div>) : songs.map((song,i)=><div className="mine-row" key={song.id}>
//         <button onClick={()=>openSong(song)}><Cover song={song} artworkFor={artworkFor}/><span>{song.title}<small>{song.artist||'未知歌手'}{song.cloudPending?' · 待下载':song.lyricsOnly?' · 仅歌词':''}</small></span>
//         <small>{song.lines?.length ? progress[i]+'/'+song.lines.length+' 句':''}</small></button>
//         <button aria-label={'更多操作：'+song.title} onClick={()=>setMenuSong(song)}><MoreVertical size={19}/></button>
//       </div>)}
//       {!(lists?playlists:songs).length && <button className="mine-empty" disabled={!songsReady} onClick={lists?openCreatePlaylistDialog:onImport}>{!songsReady?'正在读取歌曲库…':lists?'创建第一个歌单':'导入第一首歌曲'}</button>}
//     </div>
//     {resume && <div className="mine-resume">
//       <button onClick={()=>openSong(resume)}><Cover song={resume} artworkFor={artworkFor}/><span>继续学习 · {resume.title}</span><CirclePlay size={27}/></button>
//       <button aria-label="打开歌曲库" onClick={()=>onLibrary()}><ListMusic/></button>
//     </div>}
//   </section>
// }
//
//
// 「我的收藏」实时展示全部歌曲，不在自定义歌单里复制歌曲编号。
export default function AndroidMine({visibleSongs:songs,openSong,openCreatePlaylistDialog,openManagePlaylistDialog,openCollectionCoverDialog,collectionCoverUrl,playlists=[],songsReady,words,wordBook,level,learnedBySong,studyStats:providedStudyStats,artworkFor,recent,onImport,onPlaylist,onSettings,onHelp,onCloud,onHistory}) {
  const [book,setBook]=useState(false)
  const ids=new Set(songs.map(s=>s.id))
  const liveStudyStats=React.useSyncExternalStore(subscribeStudyStats,currentStudyStats,()=>emptyStudyStats)
  const stats=providedStudyStats||liveStudyStats
  // 只有整首歌的全部句子都掌握了，才算掌握这首歌。
  // 原 const masteredSongs=countMasteredSongs(songs,learnedBySong)
  const builtinPlaylists=React.useMemo(()=>buildBuiltinPlaylists(songs,learnedBySong),[songs,learnedBySong])
  const masteredSongs=builtinPlaylists[0].songs.length
  const resume=recent && ids.has(recent.id) ? recent : null
  const shortcuts=[['最近',History,onHistory],['导入歌曲',Download,onImport],['云同步',Cloud,onCloud],['外观',Palette,()=>onSettings('theme')]]
  return <section className="uta-mine" aria-label="我的">
    <div className="mine-scroll coast">
      <header className="coast-head"><h1>我的</h1><button aria-label="帮助" onClick={onHelp}><CircleHelp/></button><button aria-label="设置" onClick={()=>onSettings()}><Settings/></button></header>
      <div className="mine-person">
        <ProfilePanel/>
        <button aria-label="编辑个人资料" onClick={()=>onSettings('profile')}><span>{level==='beginner'?'入门':level}</span><Pencil size={15}/></button>
      </div>
      {/* 原三项统计保留对照：[['歌曲',songs.length],['已掌握句子',learned],['熟词',words]] */}
      <div className="mine-stats">{[['学习时长',formatStudyHours(stats.totalMs)],['学习天数',formatStudyDays(stats.days)],['已掌握歌曲',masteredSongs]].map(([label,count])=><div key={label}><strong>{count}</strong>{label}</div>)}</div>
      {/* 原快捷行 <div className="mine-shortcuts">{shortcuts.map(([label,Icon,action])=><button key={label} onClick={action}><Icon/>{label}</button>)}</div> */}
      <div className="mine-shortcuts">{shortcuts.map(([label,Icon,action])=>Icon===Cloud
        ? <CloudShortcut key={label} onClick={action}/>
        : <button key={label} onClick={action}><Icon/>{label}</button>)}</div>
      <div className="mine-tabs" role="group" aria-label="我的内容">
        <button aria-pressed={!book} onClick={()=>setBook(false)}>音乐</button>
        <button aria-pressed={book} onClick={()=>setBook(true)}>熟词本</button>
        {/* 原页签右侧入口 {!book&&<button disabled={!songsReady} aria-label="新建歌单" onClick={openCreatePlaylistDialog}><Plus size={21}/></button>} */}
      </div>
      {book?wordBook:<div className="mine-playlists">
        <div className="mine-row mine-collection">
          <button onClick={()=>onPlaylist(null)}>
            {/* 原固定爱心 <span className="mine-cover mine-heart"><Heart size={23} fill="currentColor"/></span> */}
            <PlaylistCover small playlist={{name:'我的收藏',isCollection:true,customCoverUrl:collectionCoverUrl}} songs={songs} artworkFor={artworkFor}/>
            <span>我的收藏<small>{songsReady?songs.length+' 首歌曲':'正在读取歌曲库…'}</small></span>
            {/* 原箭头 <ChevronRight size={19}/>，右侧改用和其他歌单一致的独立操作入口。 */}
          </button>
          <button type="button" aria-label="设置我的收藏封面" onClick={openCollectionCoverDialog}><MoreVertical size={19}/></button>
        </div>
        {/* 自动歌单整行只负责打开详情，不提供管理菜单。 */}
        {builtinPlaylists.map(list=><div className="mine-row mine-builtin" key={list.id}>
          <button type="button" onClick={()=>onPlaylist(list.id)}>
            <PlaylistCover small playlist={list} songs={list.songs} artworkFor={artworkFor}/>
            <span>{list.name}<small>{songsReady?list.songs.length+' 首歌曲':'正在读取歌曲库…'}</small></span>
          </button>
        </div>)}
        {playlists.map(list=><div className="mine-row" key={list.id}>
          <button onClick={()=>onPlaylist(list.id)}><PlaylistCover playlist={list} songs={songs} artworkFor={artworkFor} small/><span>{list.name}<small>{countPlaylistSongs(list,ids)} 首歌曲</small></span></button>
          <button disabled={!songsReady} aria-label={'管理歌单：'+list.name} onClick={()=>openManagePlaylistDialog(list)}><MoreVertical size={19}/></button>
        </div>)}
        {/* 原来未创建歌单时紧接「我的收藏」，现在始终排在所有歌单末尾。 */}
        <div className="mine-row mine-create">
          <button type="button" disabled={!songsReady} onClick={openCreatePlaylistDialog}>
            <span className="mine-cover" aria-hidden="true"><Plus size={23}/></span>
            <span>新建歌单</span>
          </button>
        </div>
      </div>}
    </div>
    {resume && <div className="mine-resume">
      <button onClick={()=>openSong(resume)}><Cover song={resume} artworkFor={artworkFor}/><span>继续学习 · {resume.title}</span><CirclePlay size={27}/></button>
      <button aria-label="打开我的收藏" onClick={()=>onPlaylist(null)}><ListMusic/></button>
    </div>}
  </section>
}

// 独立详情只显示当前歌单。无效编号不回退成全量列表，避免把另一份歌单当成当前歌单。
// 原参数 playlistId,activePlaylist,visibleSongs，另传只读分类以隔离管理操作。
export function MinePlaylist({playlistId,activePlaylist,builtinPlaylist,visibleSongs,allSongs,songsReady,learnedBySong,artworkFor,
  search,onSearch,onBack,onImport,openManagePlaylistDialog,openSong,setMenuSong,openSort,sortName,beginPress,movePress,endPress}) {
  const collection=playlistId===null
  // 原 const list=collection?null:activePlaylist
  // 原 const title=collection?'我的收藏':list?.name||'歌单不存在'
  // 原 const total=collection?allSongs.length:list?countPlaylistSongs(list,new Set(allSongs.map(s=>s.id))):0
  // 只有自定义歌单有管理和添加入口，搜索不改变分类总数。
  const list=collection||builtinPlaylist?null:activePlaylist
  const title=collection?'我的收藏':builtinPlaylist?.name||list?.name||'歌单不存在'
  const total=collection?allSongs.length:builtinPlaylist?builtinPlaylist.songs.length:list?countPlaylistSongs(list,new Set(allSongs.map(s=>s.id))):0
  const manage=()=>openManagePlaylistDialog(list)
  return <section className="uta-mine mine-detail" aria-label={title}>
    <header className="coast-head">
      <button aria-label="返回我的" onClick={onBack}><ArrowLeft/></button>
      <strong>{title}</strong>
      {/* 自动歌单保留空白占位，标题与返回按钮沿用原布局。 */}
      {builtinPlaylist?<span/>:collection?<button aria-label="导入歌曲" onClick={onImport}><Download size={21}/></button>:
        <button aria-label="管理歌单" disabled={!songsReady||!list} onClick={manage}><MoreVertical/></button>}
    </header>
    {/* 原 (collection||list) 仅显示全库与自定义歌单。 */}
    {(collection||builtinPlaylist||list)&&<>
      <div className="mine-tools">
        <label><Search size={18}/><input type="search" value={search} onChange={e=>onSearch(e.target.value)} aria-label="搜索歌单" placeholder="搜索歌曲或歌手"/></label>
        <button onClick={openSort} aria-label={'排序：'+sortName}><ArrowUpDown size={17}/>{sortName}</button>
      </div>
      <div className="mine-count"><span>{search.trim()?visibleSongs.length+' / ':''}{total} 首歌曲</span>
        {list&&<button disabled={!songsReady} onClick={manage}><Plus size={16}/>添加歌曲</button>}
      </div>
      <div className="mine-scroll" key={search+sortName}>
        {visibleSongs.map(song=><div className="mine-row" key={song.id}>
          <button onClick={()=>openSong(song)} onPointerDown={event=>beginPress(song,event)} onPointerMove={movePress}
            onPointerUp={endPress} onPointerCancel={endPress} onPointerLeave={endPress}>
            <Cover song={song} artworkFor={artworkFor}/>
            <span>{song.title}<small>{song.artist||'未知歌手'}{song.cloudPending?' · 待下载':song.lyricsOnly?' · 仅歌词':''}</small></span>
            <small>{song.lines?.length?countLearnedLines(song,learnedBySong)+'/'+song.lines.length+' 句':''}</small>
          </button>
          <button aria-label={'更多操作：'+song.title} onClick={()=>setMenuSong(song)}><MoreVertical size={19}/></button>
        </div>)}
        {!visibleSongs.length&&<div className="mine-no-songs">
          {!songsReady?'正在读取歌曲库…':search.trim()?<>没有匹配的歌曲<button onClick={()=>onSearch('')}>清除搜索</button></>:
            /* 原空态仅区分收藏和自定义歌单，自动分类没有手动添加入口。 */
            builtinPlaylist?'当前分类暂无歌曲':collection?<button onClick={onImport}>导入第一首歌曲</button>:'这张歌单还没有歌曲'}
        </div>}
      </div>
    </>}
  </section>
}

// 独立历史页只提供返回和打开歌曲，沿用歌曲库的选歌及下载确认。
export function PlayHistory({songs,ids,artworkFor,onOpen,onBack}) {
  const byId = new Map(songs.map(song=>[song.id,song]))
  const played = ids.map(id=>byId.get(id)).filter(Boolean)
  return <section className="uta-mine play-history" aria-label="播放历史">
    <header className="coast-head">
      <button aria-label="返回我的" onClick={onBack}><ArrowLeft/></button>
      <strong>播放历史</strong><span/>
    </header>
    <div className="mine-scroll">
      {played.map(song=><div className="mine-row" key={song.id}>
        <button onClick={()=>onOpen(song.id)}>
          <Cover song={song} artworkFor={artworkFor}/>
          <span>{song.title}<small>{song.artist||'未知歌手'}{song.cloudPending?' · 待下载':''}</small></span>
          <ChevronRight size={18}/>
        </button>
      </div>)}
      {!played.length&&<p>还没有播放记录。播放歌曲后会显示在这里。</p>}
    </div>
  </section>
}
