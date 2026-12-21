import React from 'react'
import {BookOpen,BookCheck,UserRound,LibraryBig,Plus,ChevronRight,Settings,Play,Music2,Palette,CircleHelp} from 'lucide-react'
import ProfilePanel from '/src/components/ProfilePanel.jsx'
import {recentLibrarySongs} from '../lib/recentSongs'
import {readStudyResume, studyResumeSummary} from '../lib/studyResume.js'

// 第二版展示层完整保留于baseline/AndroidHome.jsx；本版按用户要求回到首版的紧凑结构。
function Cover({song,artworkFor,className=''}){const url=song&&artworkFor?.(song)?.artworkUrl;return <span className={'refined-cover '+className}>{url?<img src={url} alt="" referrerPolicy="no-referrer"/>:<Music2 size={24}/>}</span>}
export default function AndroidHome({tab,songs=[],recentSongIds=[],artworkFor,learnedBySong={},onOpenSong,onImport,onOpenLibrary,onOpenSettings,onOpenHelp,recentLearn}){
 const library=songs.filter(song=>!song.isDemo),recent=library.find(song=>song.id===recentLearn?.song?.id)||library[0],mine=tab==='mine',learned=Object.values(learnedBySong).reduce((total,ids)=>total+(ids?.length||0),0)
 // 原列表用 library.slice(0,3)；现在按学习历史的顺序显示。
 const recentSongs=recentLibrarySongs(songs,recentSongIds)
 // 返回首页后重新读取本机位置，掌握数独立按当前歌词校验。
 const summary=recent && !mine ? studyResumeSummary(recent,learnedBySong,readStudyResume(recent.id)) : null
 // 横屏卡片区在近期记录不足时用歌曲库补齐，竖屏保留原近期列表。
 const tabletSongs=[...recentSongs,...library.filter(song=>!recentSongs.some(recentSong=>recentSong.id===song.id)).slice(0,3-recentSongs.length)]
 // 五个入口沿用资料卡下方的功能列表。
 const shortcuts=[
  ['歌曲库','管理歌曲与歌词',LibraryBig,onOpenLibrary],
  ['导入歌曲','音频、文件与在线歌词',Plus,onImport],
  ['外观','主题、字体与背景',Palette,()=>onOpenSettings('theme')],
  ['帮助','使用指南与问题反馈',CircleHelp,onOpenHelp],
  ['设置','AI、来源、备份与关于',Settings,()=>onOpenSettings()],
 ]
 return <section className={'refined-home '+(mine?'refined-mine':'refined-learn')} aria-label={mine?'我的':'学习首页'}>
  <header className="refined-page-heading"><h1>{mine?'我的':'学习'}</h1>{!mine&&<button type="button" className="refined-icon" aria-label="打开歌曲库" onClick={onOpenLibrary}><LibraryBig size={22}/></button>}</header>
  {mine?<>
   {/* 将两项学习统计移到昵称下方，功能列表沿用原入口布局。 */}
   <section className="refined-identity" aria-label="个人资料">
    <ProfilePanel/>
    <button type="button" className="refined-profile-link" aria-label="编辑个人资料" onClick={()=>onOpenSettings('profile')}><span>个人资料</span><ChevronRight size={17}/></button>
    <div className="refined-statistics">
     <span><strong>{library.length}</strong> 首歌曲</span>
     {/* 原复习统计：<span><strong>{reviewItems.length}</strong><small>个复习单元</small></span> */}
     <span><strong>{learned}</strong> 句已掌握</span>
    </div>
   </section>
   <nav className="refined-shortcuts" aria-label="我的功能">{shortcuts.map(([label,description,Icon,onClick])=><button type="button" key={label} onClick={onClick}><Icon size={22}/><span><strong>{label}</strong><small>{description}</small></span><ChevronRight size={18}/></button>)}</nav>
  </>:<>
   {/* 旧整卡按钮保留对照，改用两个独立操作。
   {recent?<button type="button" className="refined-continue" aria-label={'继续学习 '+recent.title} onClick={()=>onOpenSong(recent.id)}><Cover song={recent} artworkFor={artworkFor}/><span className="refined-cover-shade"/><span className="refined-continue-copy"><small>继续学习</small><strong>{recent.title}</strong><span>{recent.artist||'未知歌手'}</span></span><span className="refined-continue-play"><Play size={21} fill="currentColor"/></span></button>:<div className="refined-empty"><Music2 size={32}/><h2>歌曲库还是空的</h2><p>导入音频或歌词，开始第一首歌。</p><button type="button" onClick={onImport}>导入歌曲</button></div>}
   */}
   {recent?<section className="refined-continue study-resume" aria-label="继续上次学习">
    <Cover song={recent} artworkFor={artworkFor}/>
    <div className="refined-continue-copy">
     <small>继续学习</small>
     <strong>{recent.title} — {recent.artist||'未知歌手'}</strong>
     <span>{summary.position}</span>
     <span className="study-resume-progress"><span>已掌握 {summary.learned} 句</span><span>学习进度 {summary.percent}%</span></span>
    </div>
    <div className="study-resume-actions">
     <button type="button" aria-label={'继续上次学习 '+recent.title} onClick={()=>onOpenSong(recent.id)}><Play size={16} fill="currentColor" aria-hidden="true"/>继续学习</button>
     {/* 按用户要求移除首页「从头开始」按钮，只保留「继续学习」。 */}
    </div>
   </section>:<div className="refined-empty"><Music2 size={32}/><h2>歌曲库还是空的</h2><p>导入音频或歌词，开始第一首歌。</p><button type="button" onClick={onImport}>导入歌曲</button></div>}
   <div className="refined-section-heading"><h2>我的歌曲 <small>{library.length}</small></h2><button type="button" onClick={onOpenLibrary}>全部<ChevronRight size={16}/></button></div>
   {/* 原列表：recentSongs.map；追加卡片由横屏样式控制显示。 */}
   <div className="refined-song-list">{tabletSongs.map((song,index)=><button type="button" className={'refined-song'+(index>=recentSongs.length?' tablet-extra-song':'')} key={song.id} onClick={()=>onOpenSong(song.id)} aria-label={'学习 '+song.title}><Cover song={song} artworkFor={artworkFor}/><span><strong>{song.title}</strong><small>{song.artist||'未知歌手'}{song.lyricsOnly?' · 仅歌词':''}</small></span><ChevronRight size={17}/></button>)}</div>
   {/* 首页保留一个导入入口，熟词本通过我的进入。 */}
   <button className="refined-import" type="button" onClick={onImport}><Plus size={19}/>导入歌曲</button>
  </>}
  {/* 原横屏底部继续学习条留作对照，入口统一放在页首。
  {!mine && recent && <button type="button" className="tablet-resume-bar" onClick={()=>onOpenSong(recent.id)}>
   <Cover song={recent} artworkFor={artworkFor}/><span><strong>{recent.title}</strong><small>{recent.artist||'未知歌手'}</small></span><span className="tablet-resume-action">继续学习 <ChevronRight size={18}/></span>
  </button>} */}
 </section>
}
// 三个主页保持同一底栏。原独立样式 className={'android-bottom-nav refined-nav'+(activeTab==='mine'?' mine-nav':'')}
// 三主页导航的顺序与真实滑动逻辑不变，沿用首版轻量选中胶囊。
// export function AndroidBottomNav({activeTab,onSelect}){return <nav className="android-bottom-nav refined-nav" aria-label="安卓主导航">{[['learn','学习',BookOpen],['review','熟词本',BookCheck],['mine','我的',UserRound]].map(([id,label,Icon])=><button key={id} type="button" className={activeTab===id?'active':''} aria-current={activeTab===id?'page':undefined} onClick={()=>onSelect(id)}><span><Icon size={23} strokeWidth={1.8}/></span><small>{label}</small></button>)}</nav>}
// 主导航和滑动区域只保留学习、我的。
export function AndroidBottomNav({activeTab,onSelect}){return <nav className="android-bottom-nav refined-nav" aria-label="安卓主导航">{[['learn','学习',BookOpen],['mine','我的',UserRound]].map(([id,label,Icon])=><button key={id} type="button" className={activeTab===id?'active':''} aria-current={activeTab===id?'page':undefined} onClick={()=>onSelect(id)}><span><Icon size={23} strokeWidth={1.8}/></span><small>{label}</small></button>)}</nav>}
