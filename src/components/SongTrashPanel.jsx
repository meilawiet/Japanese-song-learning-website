import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clearSongTrash, deleteSongTrash, listSongTrash, purgeExpiredTrash, remainingTrashDays } from '../lib/songTrash.js'

// 旧 settings-data-card 内联确认会随列表滚动，改用独立遮罩并隔离设置页焦点。
export default function SongTrashPanel({ onRestore }) {
  const [entries, setEntries] = useState([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [confirmation, setConfirmation] = useState(null)
  const dialog = useRef(null)
  const summary = useRef(null)
  const returnFocus = useRef(null)
  async function refresh() { await purgeExpiredTrash(); setEntries(await listSongTrash()) }
  useEffect(() => { refresh().catch(() => setMessage('无法读取回收站，请检查可用空间后重试。')) }, [])
  useEffect(() => {
    const cancel = () => dialog.current?.querySelector('[data-cancel]')?.focus()
    const constrain = event => {
      if (confirmation && !busy && !dialog.current?.contains(event.target)) cancel()
    }
    if (confirmation && !busy) cancel()
    else if (!busy && returnFocus.current) {
      const previous = returnFocus.current
      returnFocus.current = null
      if (previous.isConnected && !previous.disabled) previous.focus()
      else summary.current?.focus()
    }
    const back = event => {
      if (confirmation || busy) { event.preventDefault(); event.stopImmediatePropagation(); if (!busy) setConfirmation(null) }
    }
    const key = event => {
      if (event.key === 'Escape') back(event)
      if (confirmation && event.key === 'Tab') {
        // 阻止外层设置弹窗的 Tab 处理器再次接管。
        event.preventDefault()
        event.stopImmediatePropagation()
        const buttons = dialog.current.querySelectorAll('button')
        if (!busy) buttons[document.activeElement === buttons[0] ? 1 : 0]?.focus()
      }
    }
    window.addEventListener('uta:navigate-back', back, true)
    document.addEventListener('keydown', key, true)
    document.addEventListener('focusin', constrain, true)
    return () => { window.removeEventListener('uta:navigate-back', back, {capture:true}); document.removeEventListener('keydown', key, {capture:true}); document.removeEventListener('focusin', constrain, {capture:true}) }
  }, [confirmation, busy])
  async function run(action) {
    if (busy) return
    setBusy(true); setMessage('')
    try { await action(); setConfirmation(null); await refresh() }
    catch (error) { setMessage(error.message || '操作失败，数据仍保留，请重试。') }
    finally { setBusy(false) }
  }
  function confirm(value, event) { returnFocus.current = event.currentTarget; setMessage(''); setConfirmation(value) }
  const size = bytes => `${(bytes / 1024 / 1024).toFixed(2)} MB`
  return <section className="song-trash-panel" aria-label="歌曲回收站" aria-busy={busy}>
    <p>删除的歌曲仅在本机保留 30 天，不参与云备份或跨端同步。到期自动清理，彻底删除后不可恢复。</p>
    <div className="song-trash-summary"><span ref={summary} tabIndex={-1}>共 {entries.length} 首</span>
      <button type="button" className="song-trash-danger" disabled={busy || !entries.length || !!confirmation} onClick={event => confirm({ all: true }, event)}>清空回收站</button>
    </div>
    {message && !confirmation && <p role="alert">{message}</p>}
    {confirmation && createPortal(<div className="song-trash-backdrop" onClick={event => {
      event.stopPropagation()
      if (!busy && event.target === event.currentTarget) setConfirmation(null)
    }}>
      <section ref={dialog} className="song-trash-dialog" role="alertdialog" aria-modal="true" aria-labelledby="trash-title" aria-describedby="trash-warning">
        <h4 id="trash-title">{confirmation.all ? '清空回收站？' : `彻底删除《${confirmation.song.title}》？`}</h4>
        <p id="trash-warning">此操作不可恢复，将永久释放对应音频和关联数据占用的空间。</p>
        {message && <p role="alert">{message}</p>}
        <div className="song-trash-actions">
          <button type="button" data-cancel disabled={busy} onClick={() => setConfirmation(null)}>取消</button>
          <button type="button" className="song-trash-confirm" disabled={busy} onClick={() => run(() => confirmation.all ? clearSongTrash() : deleteSongTrash(confirmation.id))}>{confirmation.all ? '确认清空' : '确认彻底删除'}</button>
        </div>
      </section>
    </div>, document.body)}
    {!entries.length && !busy && <p className="song-trash-card">回收站为空。删除的歌曲会在这里保留 30 天。</p>}
    {entries.map(entry => <article className="song-trash-card" key={entry.id}>
      <div><h4>{entry.song.title}</h4><p>{entry.song.artist || '未知歌手'} · {new Date(entry.deletedAt).toLocaleDateString('zh-CN')} 删除 · 剩余 {remainingTrashDays(entry)} 天</p>
        <p>音频 {size(entry.audioBytes)} · 估算占用 {size(entry.estimatedBytes)}</p>
        <p>歌词 {entry.song.lines?.length || 0} 句 · 学习与人工编辑 · AI 解析 · 对话 {entry.extras.chats?.length || 0} 条 · 复核历史 {entry.extras.reviews?.length || 0} 条 · 歌单 {entry.memberships.length} 个 · 时间戳</p>
        <div className="song-trash-actions">
        <button type="button" className="song-trash-restore" disabled={busy || Boolean(confirmation)} onClick={() => run(() => onRestore(entry))}>恢复</button>
        <button type="button" className="song-trash-danger" disabled={busy || Boolean(confirmation)} onClick={event => confirm(entry, event)}>彻底删除</button>
        </div></div>
    </article>)}
  </section>
}
