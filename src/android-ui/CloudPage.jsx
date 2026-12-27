import {OtherBackups} from './OtherBackups.jsx'
import {syncIndicator,syncMode,newestFirst} from '../lib/cloudSync.js'
// 原 import React from 'react'，增加上传确认弹窗的状态和返回处理。
import React, {useEffect, useRef, useState} from 'react'
// import {deviceLabel,keepCount} from '../lib/cloudHistory.js'
// 小快照按 KB 显示，避免小于 0.05 MB 时被四舍五入为零。
// import {deviceLabel,keepCount,cloudSpace,spaceText} from '../lib/cloudHistory.js'
import {compactEnabled} from '../lib/cloudCompact.js'
// import {deviceLabel,keepCount,compatible,nutstore,cloudSpace,spaceText} from '../lib/cloudHistory.js'
import {externalCandidates,deviceLabel,keepCount,compatible,nutstore,cloudSpace,spaceText} from '../lib/cloudHistory.js'
import {ArrowLeft, Settings, History, Archive, Power, Clock, ListMusic, Upload, RefreshCw, ShieldCheck, FileBox, ChevronRight} from 'lucide-react'
import {CloudSheet,IntervalPicker} from './CloudSheets'

// 仅显示本机已确认的上传时间，避免把另一台设备的备份当作本机备份。
function lastSuccess(config){
  try {
    const record=JSON.parse(localStorage.getItem('uta-webdav-last-success'))
    if(record?.url===config.url && record.username===config.username)return new Date(record.time).toLocaleString('zh-CN')
  }catch{/* 旧版本没有成功时间 */}
  return '暂无记录'
}

// 同年省略年份和秒，完整时间保留在标题里；无效日期回退到文件名。
function fileTime(file){
  const date=new Date(file.modified||'')
  if(!Number.isFinite(date.getTime()))return file.name
  const now=new Date(),yesterday=new Date()
  yesterday.setDate(now.getDate()-1)
  const day=date.toDateString()===now.toDateString()?'今天':date.toDateString()===yesterday.toDateString()?'昨天':
    date.toLocaleDateString('zh-CN',{year:date.getFullYear()===now.getFullYear()?undefined:'numeric',month:'2-digit',day:'2-digit'})
  return day+' '+date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
}

// 保存仍用秒，页面优先显示整小时或整分钟。
function intervalLabel(value){
  const seconds=Number(value)
  if(!seconds)return '定时检查已停用'
  if(seconds%3600===0)return seconds/3600+' 小时'
  if(seconds%60===0)return seconds/60+' 分钟'
  return seconds+' 秒'
}

// 单独上传跳过日常同步的差异检查。只有确认键可以调用上传，取消及系统返回不触发同步。
function ManualUpload({config,disabled,upload}){
  const dialog=useRef(null)
  // 确认只对打开弹窗时的配置生效。忙碌或配置变化时立即卸载，避免沿用旧确认。
  const [pending,setPending]=useState(null)
  const asking=!!pending&&pending===config&&!disabled
  useEffect(()=>{
    if(!asking){setPending(null);return}
    const box=dialog.current
    box.showModal()
    const cancel=event=>{
      if(!box.open)return
      event.preventDefault()
      box.close()
      setPending(null)
    }
    window.addEventListener('uta:navigate-back',cancel)
    return ()=>{
      window.removeEventListener('uta:navigate-back',cancel)
      box.close()
    }
  },[asking])

  function confirmUpload(){
    if(disabled||!dialog.current?.open)return
    dialog.current.close()
    setPending(null)
    upload()
  }

  // 仅在弹窗里展示目标主机，不显示账号、密码、路径和查询参数。
  let host=''
  if(asking){
    try{host=new URL(config.url).host}catch{/* 地址校验沿用原连接逻辑。 */}
  }
  return <div className="dav-row dav-manual-upload">
    {/* 原文：单独上传本机备份 */}<Upload size={19}/><span>单独备份到云端 · {compactEnabled(config)?'精简':'兼容'}</span>
    <button type="button" disabled={disabled} aria-label="上传本机备份" aria-haspopup="dialog" onClick={()=>setPending(config)}>上传</button>
    {asking&&<dialog ref={dialog} className="dav-upload-confirm" aria-labelledby="dav-upload-title" aria-describedby="dav-upload-description" onCancel={()=>setPending(null)}>
      <h2 id="dav-upload-title">上传本机备份？</h2>
      <div id="dav-upload-description">
        {/* 提交前说明当前格式及首传的额外开销。 */}
        <p>{compactEnabled(config)?'精简备份 · 首次需上传歌曲目录和图片，旧版及未适配的电脑端无法读取。':'兼容备份 · 每次包含歌曲目录和图片，主文件较大。'}</p>
        <p>将在 WebDAV{host?'（'+host+'）':''} 新增一份本机备份，不会合并云端数据。</p>
        <p>将上传歌曲、学习记录、熟词本、歌单、个人资料、对话和 AI 配置。</p>
        {config.includeKey?<p role="alert">本次包含 API Key。能读取备份的人也能使用你的密钥。</p>:<p>本次不包含 API Key。</p>}
        {config.autoPrune===true&&<p>已开启自动清理，上传成功后可能删除云端由本机创建的旧备份。</p>}
      </div>
      <div className="dav-actions">
        <button type="button" onClick={()=>setPending(null)}>取消</button>
        <button type="button" className="dav-primary" disabled={disabled} onClick={confirmUpload}>确认上传</button>
      </div>
    </dialog>}
  </div>
}

// export default function CloudPage({config,files,connected,loading,busy,progress,transfer,message,error,editing,ready,refresh,edit,back,upload,download,toggle,children,sync,state={},review,preview,skip,plan,pin,prune}){
//   const configured=Boolean(config.url&&config.username&&config.password)
//   const locked=loading||!!busy
//   // 保留原来按服务商显示名称、固定深蓝配色的布局供对照。
// //   const provider=/^https:\/\/(?:[\w-]+\.)*jianguoyun\.com[/:]/i.test(config.url)?'坚果云':'WebDAV'
// //   // 当前图标库没有 CloudCheck，用云朵叠加成功标记。
// //   const status=loading?'读取配置中':!configured?'未配置':busy==='读取云端'?'连接中':connected?'已连接':'未连接'
// //   // 以服务器修改时间排序，缺失时间的旧快照维持文件名顺序。
// //   const sorted=newestFirst(files)
// //   const mode=syncMode(config)
// //   const label={manual:'手动',scheduled:'定时 · '+intervalLabel(config.syncSeconds),realtime:'实时 · 30 秒'}[mode]
// //   return <section key={String(editing)} className="coast cloud-page">
// //     <header className="coast-head">
// //       <button aria-label="返回" disabled={!!busy&&busy!=='读取云端'} onClick={back}><ArrowLeft/></button>
// //       <strong>{editing?'WebDAV 设置':'云同步'}</strong>
// //       {editing?<span/>:<button aria-label="连接设置" disabled={locked} onClick={edit}><Settings/></button>}
// //     </header>
// //     {!editing&&<div className="cloud-hero">
// //       <div style={{position:"relative"}}><Cloud size={68} strokeWidth={1.5}/>{connected&&<Check style={{position:"absolute",top:25,left:"calc(50% - 12px)"}}/>}</div>
// //       <div>{provider} <small data-ok={connected}>{status}</small></div>
// //       <p>本机上次备份　{lastSuccess(config)}</p>
// //       <button disabled={locked||(configured&&!ready)} onClick={configured?sync:edit}><RefreshCw size={21}/>{configured?'立即同步':'配置云同步'}</button>
// //     </div>}
// //     {children}
// //     {busy&&<p role="status">{busy}中 {progress>0?progress+'%':''} {transfer}</p>}
// //     {error&&<p role="alert">{error}</p>}
// //     {message&&<p role="status">{message}</p>}
// //     {!editing&&<>
// //       {/* 日常入口不直接覆盖，先核对差异。手动快照仍可在下方单独操作。 */}
// //       {state.pending&&<div className="cloud-review">
// //         <strong>待核对 · {state.pending.count?'发现 '+state.pending.count+' 首新编号歌曲':'没有新编号歌曲'}</strong>
// //         {state.pending.modified&&<p>{fileTime(state.pending)} 的快照 · 自动上传已暂停</p>}
// //         {state.pending.remaining>1&&<p>还有 {state.pending.remaining-1} 份快照待检查</p>}
// //         {state.pending.similar>0&&<p>其中 {state.pending.similar} 首与已有歌曲同名同歌手，可能重复。请先核对。</p>}
// //         {review?<><ul>{review.diff.added.map(song=><li key={song.id}>{song.title} · {song.artist||'未知歌手'}</li>)}</ul>
// //           <p>查看导入详情核对同曲和进度。默认只添加新歌，也可选择合并记录。</p>
// //           <button disabled={locked} onClick={preview}>查看导入详情</button><button disabled={locked} onClick={skip}>跳过本次</button></>:<p>点击立即同步查看详情。</p>}
// //       </div>}
// //       <div className="cloud-options">
// //         <button disabled={locked} onClick={edit}><RefreshCw size={19}/><span>同步模式<small>{label}</small></span></button>
// //         <button role="switch" aria-label="自动同步" aria-checked={config.auto} disabled={locked||!configured} onClick={config.auto?toggle:edit}><i/></button>
// //         <button disabled={locked} onClick={edit}><Folder size={19}/>上传范围<small>{config.includeKey?'包含':'不含'} API Key</small><ChevronRight size={17}/></button>
// //       </div>
// //       {state.lastCheck>0&&<small>上次检查　{new Date(state.lastCheck).toLocaleString('zh-CN')}</small>}
// //       <details className="cloud-log"><summary>同步记录 · {state.log?.[0]?.message||'暂无记录'}</summary>
// //         {state.log?.map(({time,message},index)=><p key={index}>{new Date(time).toLocaleString('zh-CN')}　{message}</p>)}
// //       </details>
// //       <button className="cloud-upload" disabled={locked||!configured||!ready} onClick={upload}><Upload size={18}/>单独上传本机备份</button>
// //       <h2>云端备份<button aria-label="刷新云端备份" disabled={locked||!configured} onClick={refresh}><RefreshCw size={21}/></button></h2>
// //       <p><ShieldCheck size={17}/>默认只添加新歌，保留本机学习记录</p>
// //       {connected&&!files.length&&<p>云端暂无备份</p>}
// //       {sorted.map((file,i)=><div className="cloud-file" key={file.name}>
// //         <FileBox/><div title={file.modified||file.name}>{fileTime(file)} {!i&&<b>最新</b>}<small>{(file.size/1048576).toFixed(1)} MB</small></div>
// //         <button disabled={locked||!ready} onClick={()=>download(file)}>下载并预览</button>
// //       </div>)}
// //       <p>音频可在歌曲库按需下载。</p>
// //       {/* 原备份设置移至同步记录上方。
// //       <h2>备份设置</h2>
// //       <div className="cloud-options">
// //         <button disabled={locked} onClick={edit}><RefreshCw size={19}/><span>自动备份<small>仅在应用打开时检查 · {intervalLabel(config.syncSeconds)}</small></span></button>
// //         <button role="switch" aria-label="自动备份" aria-checked={config.auto} disabled={locked||!configured} onClick={toggle}><i/></button>
// //         <button disabled={locked} onClick={edit}><Folder size={19}/>上传范围<small>{config.includeKey?'包含':'不含'} API Key</small><ChevronRight size={17}/></button>
// //       </div> */}
// //     </>}
// //   </section>
//   // 所有服务统一展示协议，服务器地址和用户信息只在编辑时出现。
//   const status=loading?'读取配置中':!configured?'未配置':busy==='读取云端'?'连接中':connected?'已连接':'未连接'
//   const mode=syncMode(config)
//   const label={manual:'手动',scheduled:intervalLabel(config.syncSeconds),realtime:'实时'}[mode]
//   const sorted=newestFirst(files)
//   const checked=state.lastCheck?new Date(state.lastCheck).toLocaleString('zh-CN'):''
//   return <section key={String(editing)} className="dav-page">
//     <header className="dav-header">
//       <button type="button" aria-label="返回" disabled={(loading||!!busy)&&busy!=='读取云端'} onClick={back}><ArrowLeft/></button>
//       {/* 原标题 {editing?'WebDAV 设置':'云同步'}。快捷入口只展示对应的选项。 */}
//       <strong>{editing==='mode'?'同步模式':editing==='scope'?'上传范围':editing?'WebDAV 设置':'云同步'}</strong>
//       {editing?<span/>:<button type="button" aria-label="连接设置" disabled={locked} onClick={edit}><Settings/></button>}
//     </header>
//     {!editing&&<section className="dav-card dav-service">
//       <div className="dav-row">
//         <span className="dav-icon"><Cloud size={26}/></span>
//         <div className="dav-info"><div className="dav-name"><strong>WebDAV</strong>
//           <span data-ok={connected}>{status}</span></div>
//           <small>{configured?'上次备份 · '+lastSuccess(config):'可连接支持 WebDAV 的云存储服务'}</small>
//         </div>
//       </div>
//       <button className="dav-primary" disabled={locked||(configured&&!ready)} onClick={configured?sync:edit}>
//         <RefreshCw size={19}/>{configured?'立即同步':'配置云同步'}
//       </button>
//     </section>}
//     {children}
//     {busy&&<p role="status">{busy}中 {progress>0?progress+'%':''} {transfer}</p>}
//     {error&&<p role="alert">{error}</p>}
//     {message&&<p role="status">{message}</p>}
//     {!editing&&<>
//       {state.pending&&<section className="dav-card dav-review">
//         <strong>待核对 · {state.pending.count?'发现 '+state.pending.count+' 首新编号歌曲':'没有新编号歌曲'}</strong>
//         {state.pending.modified&&<p>{fileTime(state.pending)} 的快照 · 自动上传已暂停</p>}
//         {state.pending.remaining>1&&<p>还有 {state.pending.remaining-1} 份快照待检查</p>}
//         {state.pending.similar>0&&<p>其中 {state.pending.similar} 首同名同歌手，可能重复。请先核对。</p>}
//         {review?<><ul>{review.diff.added.map(song=><li key={song.id}>{song.title} · {song.artist||'未知歌手'}</li>)}</ul>
//           <p>查看详情核对同曲和进度。默认只添加新歌，也可选择合并记录。</p>
//           <div className="dav-actions"><button disabled={locked} onClick={skip}>跳过本次</button>
//           <button className="dav-primary" disabled={locked} onClick={preview}>查看导入详情</button></div></>
//           :<p>点击立即同步查看详情。</p>}
//       </section>}
//       {/* 重试和保留范围仅基于当前同步账号。 */}
//       {config.auto&&state.retry?.at>0&&<p role="status">自动同步待重试 · {new Date(state.retry.at).toLocaleTimeString('zh-CN')}</p>}
//       <section className="dav-card dav-options">
//         <div className="dav-mode">
//           {/* 原来两个入口均打开完整设置 <button className="dav-row" disabled={locked} onClick={edit}><RefreshCw size={19}/>同步模式<small>{label}</small><ChevronRight size={17}/></button> */}
//           <button className="dav-row" disabled={locked||!configured} onClick={()=>edit('mode')}><RefreshCw size={19}/>同步模式<small>{label}</small><ChevronRight size={17}/></button>
//           {/* 原开关开启时也打开全部设置 <button type="button" role="switch" aria-label="自动同步" aria-checked={!!config.auto} disabled={locked||!configured} onClick={config.auto?toggle:edit}><i/></button> */}
//           <button type="button" role="switch" aria-label="自动同步" aria-checked={!!config.auto} disabled={locked||!configured} onClick={config.auto?toggle:()=>edit('mode')}><i/></button>
//         </div>
//         {/* 原来两个入口均打开完整设置 <button className="dav-row" disabled={locked} onClick={edit}><Folder size={19}/>上传范围<small>{config.includeKey?'包含':'不含'} API Key</small><ChevronRight size={17}/></button> */}
//         <button className="dav-row" disabled={locked||!configured} onClick={()=>edit('scope')}><Folder size={19}/>上传范围<small>{config.includeKey?'包含':'不含'} API Key</small><ChevronRight size={17}/></button>
//         <details><summary className="dav-row"><History size={19}/>同步记录<small>{state.log?.length?state.log.length+' 条':'暂无记录'}</small><ChevronRight size={17}/></summary>
//           {checked&&<p>上次检查 · {checked}</p>}
//           {state.log?.length?state.log.map(({time,message},index)=><p key={index}>{new Date(time).toLocaleString('zh-CN')}　{message}</p>):<p>同步后会在这里显示最近的操作。</p>}
//         </details>
//         {/* 原整行点击直接上传 <button className="dav-row" disabled={locked||!configured||!ready} onClick={upload}><Upload size={19}/>单独上传本机备份<ChevronRight size={17}/></button> */}
//         <ManualUpload config={config} disabled={locked||!configured||!ready} upload={upload}/>
//       </section>
//       {plan&&files.length>0&&<section className="dav-card dav-options">
//         <details>
//           <summary className="dav-row"><ShieldCheck size={19}/>备份管理<small>{files.length} 份 · {(plan.total/1048576).toFixed(1)} MB</small><ChevronRight size={17}/></summary>
//           <p>仅统计快照，不含音频。按上传来源显示最近备份时间。</p>
//           {plan.devices.map(({label,count,latest},index)=><p key={index}>{label} · {count} 份 · {latest?new Date(latest).toLocaleString('zh-CN'):'时间未知'}</p>)}
//           <button className="dav-row" disabled={locked} onClick={edit}>自动清理<small>{config.autoPrune?'开启':'关闭'} · 保留最近 {keepCount(config)} 份</small><ChevronRight size={17}/></button>
//           <p>另保留近 7 天每天一份、近 30 天每周一份。仅清理本机有校验记录和可靠版本号的备份。</p>
//           {plan.remove.length>0?<><p>可清理 {plan.remove.length} 份，约 {(plan.bytes/1048576).toFixed(1)} MB。每次最多 10 份。{state.pending?'请先核对待处理快照。':''}</p>
//             <button className="dav-primary" disabled={locked||!!state.pending} onClick={prune}>清理历史备份</button></>
//             :<p>{plan.safe?'暂无可清理的备份。':'缺少本机已验证的版本信息，已暂停清理。'}</p>}
//         </details>
//       </section>}
//       <h2>云端备份<button aria-label="刷新云端备份" disabled={locked||!configured} onClick={refresh}><RefreshCw size={19}/></button></h2>
//       <p className="dav-hint"><ShieldCheck size={16}/>默认只添加新歌，保留本机学习记录</p>
//       {connected&&!files.length&&<p>云端暂无备份</p>}
//       {sorted.length>0&&<section className="dav-card dav-files">{sorted.map((file,i)=><div className="dav-row" key={file.name}>
//         <FileBox size={20}/><div className="dav-info" title={file.modified||file.name}>{fileTime(file)} {!i&&<b>最新</b>}<small>{plan?.quarantined?.has(file.name)&&'校验异常 · '}{plan&&deviceLabel(file.name,plan.owner)+' · '}{(file.size/1048576).toFixed(1)} MB</small></div>
//         {/* 原操作仅有下载预览，保留标记只适用于本机有有效回执的文件。 */}
//         <div className="dav-file-actions">
//           {plan?.verified.includes(file)&&<button disabled={locked} aria-pressed={plan.pinned.has(file)} onClick={()=>pin(file)}>{plan.pinned.has(file)?'已保留':'保留'}</button>}
//           <button disabled={locked||!ready} onClick={()=>download(file)}>下载并预览</button>
//         </div>
//       </div>)}</section>}
//       {sorted.length>0&&<p>音频可在歌曲库按需下载。</p>}
//     </>}
//   </section>
// }
//
// 只复用概念稿中的透明云朵和音符，页面背景由全局外观提供。
function CloudArt({warn,neutral}){
  const accent=warn?'#d07c43':'#328e86',light=warn?'#ffc597':'#91e2cc'
  return <svg className="dav-art" aria-hidden="true" viewBox="0 0 340 168" fill="none">
<defs><linearGradient id="dav-face" x1="0.32" y1="0" x2="0.66" y2="1"><stop stopColor="#fff"/><stop offset=".6" stopColor="#f9fbff"/><stop offset="1" stopColor="#c2d6f5"/></linearGradient><linearGradient id="dav-note" x1="0.55" y1="0" x2=".7" y2="1"><stop stopColor="#849fdd"/><stop offset="1" stopColor="#3d5e99"/></linearGradient><filter id="dav-sh"><feDropShadow dy="8" stdDeviation="8" floodColor="#5372a3" floodOpacity=".22"/></filter></defs>
<g stroke="#7d9fce" strokeWidth="1.25" opacity=".42">{[0,6,12,18,24].map(n=><path key={n} d={'M5 '+(85+n)+' C60 '+(36+n)+' 90 '+(143+n)+' 166 '+(88+n)+' S250 '+(116+n)+' 335 '+(48+n)}/>)}</g>
<g fill="#7896c8"><g transform="translate(56,59) rotate(-16)"><ellipse rx="5.5" ry="4" cy="15"/><path d="M4 15V-5l10 3" stroke="#7896c8" strokeWidth="3"/></g><path d="M257 36l2 7 7 2-7 2-2 7-2-7-7-2 7-2ZM87 118l1 5 5 1-5 1-1 5-1-5-5-1 5-1Z"/><circle cx="94" cy="52" r="2.5"/><circle cx="293" cy="100" r="3"/></g>
<g filter="url(#dav-sh)"><path d="M129 129a31 31 0 0 1-4-62 46 46 0 0 1 89-6 34 34 0 1 1 1 68Z" fill="#9bb5df" transform="translate(0 5)"/><path d="M129 129a31 31 0 0 1-4-62 46 46 0 0 1 89-6 34 34 0 1 1 1 68Z" fill="url(#dav-face)" stroke="#fff" strokeWidth="2"/></g>
<g fill="url(#dav-note)"><path d="M154 96V61a5 5 0 0 1 4-5l32-7q6-1 6 5v34h-7V64l-28 6v26Z"/><ellipse cx="150" cy="97" rx="11.5" ry="8.2" transform="rotate(-20 150 97)"/><ellipse cx="185" cy="89" rx="11.5" ry="8.2" transform="rotate(-20 185 89)"/></g>
{!neutral&&<><circle cx="224" cy="117" r="19" fill={accent} stroke="#f5faff" strokeWidth="3.5"/>
<path d={warn?'M224 109v9m0 6v.1':'M216.5 117l5.5 5.5 10-11'} stroke="white" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round"/>
</>}<circle cx="69" cy="111" r="3.2" fill={light}/><path d="M278 72l2 7 6 2-6 2-2 7-2-7-6-2 6-2Z" fill={light}/></svg>
}

// 历史列表单独打开，保留回执校验、手动保留与清理。
// 原 export function CloudHistory({files,plan,config,locked,edit,state={},prune,connected,refresh,pin,ready,download}){
// 明确区分只读复核与需要另行确认的清理。
// export function CloudHistory({files,plan,config,locked,edit,state={},prune,recheck,connected,refresh,pin,ready,download}){
export function CloudHistory({files,plan,config,locked,edit,state={},prune,deleteSelected,recheck,connected,refresh,pin,ready,download}){
  // 关闭页面或刷新目录后取消未提交的选择，不跨目录继承。
  const [choosing,setChoosing]=useState(false)
  useEffect(()=>setChoosing(false),[files])
  const sorted=newestFirst(files)
  const external=plan?externalCandidates(sorted,plan.owner):[]
  if(choosing&&plan&&external.length)return <OtherBackups files={external} locked={locked}
    pending={state.pending} cancel={()=>setChoosing(false)} remove={deleteSelected}/>
  // 按目录实际返回的去重附件统计，包含老快照仍在引用的文件。
  const space=cloudSpace(files)
  return <>
      {/* 他端操作放在历史页顶部，与本机保留规则分开。 */}
      {plan&&external.length>0&&<section className="dav-card dav-options">
        <button type="button" className="dav-row dav-other-entry" disabled={locked} onClick={()=>setChoosing(true)}>
          <Archive size={19}/>旧版与其他设备备份<small>选择删除 · {external.length} 份</small><ChevronRight size={17}/>
        </button>
      </section>}
      {plan&&files.length>0&&<section className="dav-card dav-options">
        {/* 原 <details>。有待处理的本机文件时直接展示原因和复核入口。 */}
      {/* 原 <details open={plan.unverified>0||!!plan.reason}> */}
        <details open={plan.remove.length>0||plan.unverified>0||!!plan.reason}>
          {/* <summary className="dav-row"><ShieldCheck size={19}/>备份管理<small>{files.length} 份 · {(plan.total/1048576).toFixed(1)} MB</small><ChevronRight size={17}/></summary>
          <p>仅统计快照，不含音频。按上传来源显示最近备份时间。</p> */}
          <summary className="dav-row"><ShieldCheck size={19}/>备份管理<small>{files.length} 份 · {spaceText(plan.total)}</small><ChevronRight size={17}/></summary>
          <p>快照与附件共 {spaceText(space.total)}{space.unknown>0&&'（另有 '+space.unknown+' 个文件大小未知）'}</p>
          <p>精简快照 {spaceText(space.compact)} · 兼容快照 {spaceText(space.legacy)}</p>
          <p>歌曲目录 {spaceText(space.catalog)} · 封面 {spaceText(space.cover)} · 头像 {spaceText(space.avatar)} · 音频 {spaceText(space.audio)}</p>
          <p>附件按实际文件统计，清理只处理快照。两种格式各保留最新一份已校验的本机备份。</p>
          {plan.devices.map(({label,count,latest},index)=><p key={index}>{label} · {count} 份 · {latest?new Date(latest).toLocaleString('zh-CN'):'时间未知'}</p>)}
          <button className="dav-row" disabled={locked} onClick={edit}>自动清理<small>{config.autoPrune?'开启':'关闭'} · 保留最近 {keepCount(config)} 份</small><ChevronRight size={17}/></button>
      {/* 原 <p>另保留近 7 天每天一份、近 30 天每周一份。仅清理本机有校验记录和可靠版本号的备份。</p> */}
          {/* 自动开关与删除方式独立，显示本机本账号最近一次清理结果。 */}
          <p>清理模式 · {compatible(config)?'坚果云兼容清理，按份数保留':'条件删除，另保留近 7 天每天一份、近 30 天每周一份'}</p>
          {state.lastPrune&&<p role="status">上次清理 · {new Date(state.lastPrune.time).toLocaleString('zh-CN')} · {state.lastPrune.note}</p>}
          {nutstore(config)&&!compatible(config)&&plan.reason&&<p>如果坚果云返回无引号版本号，可点上方「自动清理」，单独开启「坚果云兼容清理」。</p>}
          {plan.unverified>0&&<p>本机有 {plan.unverified} 份未通过版本核对，暂时保留。</p>}
          {plan.reason&&<p role="status">清理暂停，{plan.reason}。仍可备份和下载。</p>}
          {/* 只显示两次版本信息的类型，方便在手机上核对服务差异。 */}
          {plan.versionInfo&&<p>{plan.versionInfo}</p>}
          {plan.recheck?.length>0&&<button type="button" className="dav-row" disabled={locked} onClick={recheck}>
            复核本机备份<small>本次 {plan.recheck.length} 份 · 只读</small><ChevronRight size={17}/>
          </button>}
          {/* 原无候选提示 :<p>{plan.safe?'暂无可清理的备份。':'缺少本机已验证的版本信息，已暂停清理。'}</p> */}
          {/* 原大小 {(plan.bytes/1048576).toFixed(1)} MB，精简快照按需显示 KB。 */}
          {/* 原版仅展示前十份并隐藏不可用按钮。
          {plan.remove.length>0?<><p>可清理 {plan.remove.length} 份，约 {spaceText(plan.bytes)}。每次最多 10 份。{state.pending?'请先核对待处理快照。':''}</p>
            <button className="dav-primary" disabled={locked||!!state.pending} onClick={prune}>清理历史备份</button></>
            :!plan.reason&&<p>{plan.latest?'按保留规则暂无可清理的备份。':'当前目录没有本机创建的备份。'}</p>}
          */}
          {/* 预览只按本机份数计算，其他来源及共享附件不计入目标。 */}
          {plan.remove.length>0?<p>将清理本机 {plan.remove.length} 份，约 {spaceText(plan.bytes)}，保留本机 {plan.verified.length+(plan.unverified||0)-plan.remove.length} 份。其他来源和附件不动。{state.pending?'请先核对待处理快照。':''}</p>
            :!plan.reason&&<p>{plan.latest?'按保留规则暂无可清理的备份。':'当前目录没有本机创建的备份。'}</p>}
          <button className="dav-primary" disabled={locked||!!state.pending||!plan.remove.length} onClick={prune}>清理历史备份{plan.remove.length>0?' · '+plan.remove.length+' 份':''}</button>
        </details>
      </section>}
      <h2>云端备份<button aria-label="刷新云端备份" disabled={locked} onClick={refresh}><RefreshCw size={19}/></button></h2>
      <p className="dav-hint"><ShieldCheck size={16}/>默认只添加新歌，保留本机学习记录</p>
      {connected&&!files.length&&<p>云端暂无备份</p>}
      {sorted.length>0&&<section className="dav-card dav-files">{sorted.map((file,i)=><div className="dav-row" key={file.name}>
        {/* 原大小显示 {(file.size/1048576).toFixed(1)} MB，增加格式提示方便选择旧版可用的快照。 */}
        <FileBox size={20}/><div className="dav-info" title={file.modified||file.name}>{fileTime(file)} {!i&&<b>最新</b>}<small>{plan?.quarantined?.has(file.name)&&'校验异常 · '}{plan&&deviceLabel(file.name,plan.owner)+' · '}{file.name.startsWith('UTA4-')?'精简':'兼容'} · {file.size?spaceText(file.size):'大小未知'}</small></div>
        {/* 原操作仅有下载预览，保留标记只适用于本机有有效回执的文件。 */}
        <div className="dav-file-actions">
          {plan?.verified.includes(file)&&<button disabled={locked} aria-pressed={plan.pinned.has(file)} onClick={()=>pin(file)}>{plan.pinned.has(file)?'已保留':'保留'}</button>}
          <button disabled={locked||!ready||plan?.quarantined?.has(file.name)} onClick={()=>download(file)}>下载并预览</button>
        </div>
      </div>)}</section>}
      {sorted.length>0&&<p>音频可在歌曲库按需下载。</p>}
  </>
}

// 首页只给一个主操作。连接、上次检查和完成上传分别取自真实状态。
export default function CloudPage(props){
  const {config,files,connected,loading,busy,progress,transfer,message,error,editing,ready,refresh,edit,back,upload,children,sync,state={},previewOpen,setSchedule}=props
  const [sheet,setSheet]=useState('')
  const configured=Boolean(config.url&&config.username&&config.password)
//   const locked=loading||!!busy
//   const mode=syncMode(config)
//   const pending=state.pending
//   const checking=loading||busy==='读取云端'
//   // 失败与成功均取同步引擎的本地结果，不推测日志文案。
//   const failed=!!state.retry||state.outcome==='failed'
//   const title=checking?'正在连接…':!configured?'连接你的云盘':pending?
//     (pending.count?'有 '+pending.count+' 首歌待核对':'有云端变更待核对'):
//     !connected?'连接未成功':failed?'上次同步失败':state.outcome==='success'&&state.lastCheck?'上次同步成功':state.lastCheck?'已检查云端':'WebDAV 已连接'
//   const detail=checking?'WebDAV':!configured?'设置 WebDAV 后即可同步':pending?
//     [pending.similar>0&&pending.similar+' 首可能重复',config.auto&&'自动上传已暂停'].filter(Boolean).join('，')||'确认后才会导入':
//     !connected?'请检查网络或连接设置':failed?'本机资料已保留':
//     state.lastCheck?'WebDAV 已连接　·　'+fileTime({modified:state.lastCheck}):'点击立即同步，检查云端变更'
  // 自动任务与手动任务共用状态。编辑、上传与预览不抢占正在传输的连接。
  const indicator=syncIndicator(config,state)
  const syncing=indicator==='syncing'
  const waiting=indicator==='waiting'
  const locked=loading||!!busy||syncing
  const mode=syncMode(config)
  const pending=state.pending
  const checking=loading||busy==='读取云端'
  // 失败与成功均取同步引擎的本地结果，不推测日志文案。
  const failed=!!state.retry||state.outcome==='failed'
  const title=checking?'正在连接…':!configured?'连接你的云盘':syncing?'正在同步…':pending?
    (pending.count?'有 '+pending.count+' 首歌待核对':'有云端变更待核对'):
    !connected?'连接未成功':failed?'上次同步失败':waiting?'等待同步':state.outcome==='success'&&state.lastCheck?'上次同步成功':state.lastCheck?'已检查云端':'WebDAV 已连接'
  const detail=checking?'WebDAV':!configured?'设置 WebDAV 后即可同步':syncing?'WebDAV · 正在处理本机和云端数据':pending?
    [pending.similar>0&&pending.similar+' 首可能重复',config.auto&&'自动上传已暂停'].filter(Boolean).join('，')||'确认后才会导入':
    !connected?'请检查网络或连接设置':failed?'本机资料已保留':
    waiting?(mode==='manual'?'本机有改动，点立即同步':state.outbox.deferred?'本机有改动，等待下次检查':mode==='scheduled'?'本机有改动，将按设定间隔同步':'本机有改动，联网后自动同步'):
    state.lastCheck?'WebDAV 已连接　·　'+fileTime({modified:state.lastCheck}):'点击立即同步，检查云端变更'
  const action=!configured?edit:pending||connected?sync:refresh
  const close=()=>setSheet('')
  const heading={history:'历史备份',log:'同步记录',interval:'同步间隔'}[sheet]
  const info=<>
    {busy&&busy!=='读取云端'&&<p role="status">{busy}中 {progress>0?progress+'%':''} {transfer}</p>}
    {error&&<p role="alert">{error}</p>}
    {message&&<p role="status">{message}</p>}
  </>
  return <section key={String(editing)} className="dav-page">
    <header className="dav-header">
      <button type="button" aria-label="返回" disabled={locked&&busy!=='读取云端'} onClick={back}><ArrowLeft/></button>
      <strong>{editing?'WebDAV 设置':'云同步'}</strong>
      {editing?<span/>:<button type="button" aria-label="连接设置" disabled={locked} onClick={edit}><Settings/></button>}
    </header>
    {editing?children:<section className="dav-summary">
      <CloudArt warn={!!pending||failed||(!checking&&configured&&!connected)} neutral={checking||!configured||waiting||syncing}/>
      <h1>{title}</h1>
      <small>{connected&&!pending&&!failed&&!waiting&&!syncing&&<i/>}{detail}</small>
      <button type="button" className="dav-primary" disabled={locked||(configured&&!ready)} onClick={action}>
        {!configured?<Settings size={18}/>:pending?<ListMusic size={18}/>:<RefreshCw size={18}/>}
        {!configured?'配置 WebDAV':pending?'查看变更':connected||checking?'立即同步':'重试连接'}
      </button>
    </section>}
    {(!sheet||editing)&&info}
    {!editing&&configured&&<>
      {config.auto&&state.retry?.at>0&&<p role="status">自动同步待重试 · {new Date(state.retry.at).toLocaleTimeString('zh-CN')}</p>}
      <h2 className="dav-section-title">同步模式</h2>
      <div role="group" aria-label="同步模式" className="dav-modes">
        {[['manual','手动'],['realtime','实时'],['scheduled','定时']].map(([key,name])=>
          <button type="button" key={key} disabled={locked} aria-pressed={mode===key} onClick={()=>{
            // 切换到手动或实时不改用户上次的定时间隔。
            if(mode!==key)setSchedule({mode:key,auto:key!=='manual',...(key==='scheduled'&&!Number(config.syncSeconds)?{syncSeconds:86400}:{})})
          }}>{name}</button>)}
      </div>
      {mode==='scheduled'&&<button type="button" className="dav-row dav-interval" disabled={locked} onClick={()=>setSheet('interval')}>
        <Clock size={18}/>同步间隔<small>{intervalLabel(config.syncSeconds)}</small><ChevronRight size={17}/>
      </button>}
      {config.auto&&<div className="dav-mode">
        <button type="button" className="dav-row" role="switch" aria-checked={!!config.startup} disabled={locked} onClick={()=>setSchedule({startup:!config.startup})}>
          <Power size={18}/>启动时检查<i/>
        </button>
      </div>}
      <h2 className="dav-section-title">备份与记录</h2>
      {/* 上传与清理结果独立，自动清理受阻时无需进入二级页面才能发现。 */}
      {connected&&config.autoPrune===true&&props.plan?.reason&&<p role="status">自动清理暂停，{props.plan.reason}。请查看「历史备份」。</p>}
      <section className="dav-card dav-options">
        <button type="button" className="dav-row" disabled={locked} onClick={()=>setSheet('history')}><Archive size={19}/>历史备份<small>{connected&&files.length+' 份'}</small><ChevronRight size={17}/></button>
        <button type="button" className="dav-row" disabled={locked} onClick={()=>setSheet('log')}><History size={19}/>同步记录<small/><ChevronRight size={17}/></button>
        <ManualUpload config={config} disabled={locked||!ready} upload={upload}/>
      </section>
      {config.includeKey&&<small>上传包含 API Key，可在右上角设置中关闭。</small>}
      {sheet&&!previewOpen&&<CloudSheet title={heading} busy={locked} close={close}>
        {info}
        {sheet==='interval'&&<IntervalPicker seconds={config.syncSeconds} save={syncSeconds=>{close();setSchedule({syncSeconds})}}/>}
        {sheet==='history'&&<CloudHistory {...props} locked={locked} edit={()=>{close();edit()}}/>}
        {sheet==='log'&&<div className="dav-log">
          {state.lastCheck>0&&<p>上次检查 · {new Date(state.lastCheck).toLocaleString('zh-CN')}</p>}
          <p>上次备份 · {lastSuccess(config)}</p>
          {state.log?.length?state.log.map(({time,message},i)=><div key={i}><small>{new Date(time).toLocaleString('zh-CN')}</small>{message}</div>):<p>暂无同步记录</p>}
        </div>}
      </CloudSheet>}
    </>}
  </section>
}
