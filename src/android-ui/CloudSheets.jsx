import React,{useEffect,useRef,useState} from 'react'
import {Copy,Music2,X} from 'lucide-react'
import {parseSyncSeconds} from '../lib/webDavSchedule.js'

// 同一时间只展示一个底部面板，返回键先收起面板，写入期间拦截关闭。
export function CloudSheet({title,close,busy,children}){
  const ref=useRef(null)
  useEffect(()=>{
    const box=ref.current
    box.showModal()
    return ()=>box.close()
  },[])
  useEffect(()=>{
    const back=event=>{
      event.preventDefault()
      if(!busy)close()
    }
    window.addEventListener('uta:navigate-back',back)
    return ()=>window.removeEventListener('uta:navigate-back',back)
  },[busy,close])
  return <dialog className="dav-sheet" ref={ref} aria-label={title}
    onCancel={e=>{e.preventDefault();if(!busy)close()}}
    onClick={e=>{if(!busy&&e.target===ref.current&&e.clientY<ref.current.getBoundingClientRect().top)close()}}>
    <header><h2>{title}</h2><button type="button" disabled={busy} aria-label="关闭" onClick={close}><X size={20}/></button></header>
    {children}
  </dialog>
}

// 保留原先精确到秒的间隔，暂停定时同步可以直接选手动。
export function IntervalPicker({seconds,save}){
  const [value,setValue]=useState(String(seconds||''))
  const [error,setError]=useState('')
  return <form onSubmit={e=>{
    e.preventDefault()
    try{
      const n=parseSyncSeconds(value)
      if(!n)throw Error()
      save(n)
    }catch{setError('请填写有效的正整数秒数。若要暂停，请选择手动模式。')}
  }}>
    <div className="dav-modes">{[[1800,'30 分钟'],[3600,'1 小时'],[86400,'24 小时']].map(([n,label])=>
      <button key={n} type="button" aria-pressed={Number(value)===n} onClick={()=>{setValue(String(n));setError('')}}>{label}</button>)}</div>
    <label className="dav-input">自定义间隔（秒）<input name="webdav-sync-seconds" inputMode="numeric" value={value} onChange={e=>{setValue(e.target.value);setError('')}}/></label>
    {error&&<p role="alert">{error}</p>}
    <button className="dav-primary">确定</button>
  </form>
}

// 只展示身份校验后的计划。跳过不写学习数据，覆盖仅能从历史备份进入。
// 原参数还包含合并详情 children，现仅展示新歌和重复项。
export function CloudReview({preview,busy,error,restore,skip,close}){
  const {summary,syncReview,extras,manifest}=preview
  const fromSync=syncReview?.source==='sync'
  const time=new Date(syncReview?.modified||manifest.createdAt)
  const songs=new Map(manifest.songs.map(song=>[song.id,song]))
  // 疑似同曲展示本机进度，编号冲突保留实际原因。
  const entry=(song,blocked=false)=><div className="dav-change" key={song.id} data-blocked={blocked}>
    <i>{blocked?<Copy size={19}/>:<Music2 size={19}/>}</i>
    <div><strong>{song.title}</strong><small>{[songs.get(song.id)?.artist,Number.isInteger(song.learned)?'本机已掌握 '+song.learned+' 句':song.reason].filter(Boolean).join(' · ')}</small></div>
    <b>{blocked?(Number.isInteger(song.learned)?'疑似重复':'跳过'):'可添加'}</b>
  </div>
  return <CloudSheet title={fromSync?'核对云端变更':'备份预览'} close={close} busy={busy}>
    <div className="dav-preview">
      {Number.isFinite(time.getTime())&&<small>{time.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})} · 云端备份</small>}
      {/* 仅在还有其他快照时补充说明。 */}
      {fromSync&&syncReview.remaining>1&&<p>另有 {syncReview.remaining-1} 份备份将在后续同步时核对。</p>}
      {!fromSync&&<p>{manifest.songs.length} 首歌曲 · 含学习记录{extras?'、个人资料和对话':''}</p>}
      {extras?.ai?.api_key&&<p role="alert">这份备份含 API Key，请妥善保管。</p>}
      {summary.newSongs.map(song=>entry(song))}
      {summary.blocked.map(song=>entry(song,true))}
      {summary.matched.length>0&&<details><summary>已匹配 {summary.matched.length} 首已有歌曲</summary>
        {summary.matched.map(song=><p key={song.id}>{song.title}</p>)}</details>}
      <p className="dav-note">{summary.added?(summary.blocked.length?'跳过疑似重复或冲突的歌曲，保留本机进度。':'只添加新歌，保留本机歌曲和学习记录。'):'没有可直接添加的新歌，本机学习记录会保留。'}</p>
      {summary.added>0&&<button type="button" className="dav-primary" disabled={busy} onClick={()=>restore('add')}>只添加 {summary.added} 首新歌</button>}
      {/* 旧版学习记录合并入口已停用，历史备份仍可独立恢复。
      {summary.merge&&<details><summary>查看可合并的学习记录</summary>
        {children}
        <button type="button" className="dav-primary" disabled={busy} onClick={()=>restore('merge')}>{summary.added?'添加新歌并合并记录':'合并学习记录'}</button>
      </details>}
      {summary.error&&<p role="alert">{summary.error}</p>}
      */}
      {fromSync?<button type="button" disabled={busy} onClick={skip}>跳过本次…</button>
        :<button className="dav-replace" type="button" disabled={busy} onClick={()=>restore('replace')}>整份覆盖恢复…</button>}
      {busy&&<p role="status">正在处理…</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
  </CloudSheet>
}
