import { useEffect, useRef, useState } from 'react'
import { Play, RotateCcw, Sparkles, Square, X } from 'lucide-react'
import UnsavedChangesDialog from './UnsavedChangesDialog'
import { translateSplitLyricWithAi } from '../lib/annotationApi'
import { lyricGraphemes } from '../lib/lyricSegmentation'
import { lyricSplitBounds, lyricSplitParts, lyricSplitRestoration } from '../lib/lyricSplit'
import { formatLyricTime, parseLyricTime } from '../lib/lyricTiming'
import { useDesktopUnsavedDraft } from '../lib/useDesktopUnsavedDraft'

export default function LyricSplitEditor({ song, line, annotation, audioUrl, audioDuration, volume, onBack, onClose, onSave, onRestore }) {
  const bounds = lyricSplitBounds(song.lines, line.id, audioDuration)
  const graphemes = lyricGraphemes(line.text)
  const splitPoints = graphemes.slice(0, -1).filter(item => lyricSplitParts(line.text, item.end))
  const center = line.text.length / 2
  const [initialOffset] = useState(() => {
    let index = 0
    const tokenBreaks = new Set(annotation?.tokens?.map(token => (index += token.surface.length)) || [])
    const available = splitPoints.filter(point => tokenBreaks.has(point.end))
    return [...(available.length ? available : splitPoints)].sort((a, b) => Math.abs(a.end - center) - Math.abs(b.end - center))[0]?.end
  })
  const initialTime = bounds ? formatLyricTime((bounds.min + bounds.max) / 2000) : ''
  const [offset, setOffset] = useState(initialOffset)
  const [firstEndText, setFirstEndText] = useState(initialTime)
  const [secondStartText, setSecondStartText] = useState(initialTime)
  const [translations, setTranslations] = useState(['', ''])
  const [suggestions, setSuggestions] = useState(null)
  const [asking, setAsking] = useState(false)
  const [aiError, setAiError] = useState('')
  const [previewing, setPreviewing] = useState(null)
  const [previewError, setPreviewError] = useState('')
  const [leaving, setLeaving] = useState(null)
  const [confirmRestore, setConfirmRestore] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const form = useRef(null)
  const audio = useRef(null)
  const clip = useRef(null)
  const timer = useRef(null)
  const aiRequest = useRef(null)
  const parts = lyricSplitParts(line.text, offset)
  const restoration = onRestore && lyricSplitRestoration(song, line.id)
  const firstEnd = parseLyricTime(firstEndText), secondStart = parseLyricTime(secondStartText)
  const validTime = bounds && firstEnd !== null && secondStart !== null
    && firstEnd > bounds.start && firstEnd <= secondStart && secondStart < bounds.end
  const dirty = offset !== initialOffset || firstEndText !== initialTime || secondStartText !== initialTime || translations.some(Boolean)
  const canSave = Boolean(parts && validTime)
  useDesktopUnsavedDraft('lyric-split', dirty)

  useEffect(() => () => {
    aiRequest.current?.abort()
    window.clearTimeout(timer.current)
  }, [])

  function stopPreview() {
    clip.current = null
    window.clearTimeout(timer.current)
    audio.current?.pause()
    setPreviewing(null)
  }

  function monitorPreview() {
    window.clearTimeout(timer.current)
    const element = audio.current
    const current = clip.current
    if (!current || !element || element.paused || element.seeking || element.readyState < 2) return
    const remaining = Math.min(current.end, element.duration) - element.currentTime
    if (!Number.isFinite(remaining) || remaining <= 0.008) { stopPreview(); return }
    timer.current = window.setTimeout(monitorPreview, Math.ceil(remaining * 1000))
  }

  async function preview(index) {
    const element = audio.current
    if (!element || !validTime) return
    const wasPlaying = clip.current?.index === index
    stopPreview()
    if (wasPlaying) return
    setPreviewError('')
    const start = index === 0 ? bounds.start : secondStart
    const end = index === 0 ? firstEnd : bounds.end
    if (Number.isFinite(element.duration) && start >= element.duration) {
      setPreviewError('这一段的起点已超出音频长度。')
      return
    }
    const current = { index, end }
    clip.current = current
    setPreviewing(index)
    try {
      element.volume = volume
      element.currentTime = start
      await element.play()
      if (clip.current === current) monitorPreview()
    } catch {
      if (clip.current !== current) return
      stopPreview()
      setPreviewError('无法试听这段音频，请检查歌曲音频。')
    }
  }

  function setBoundary(index, value) {
    stopPreview()
    setSaveError('')
    setPreviewError('')
    if (index === 0) setFirstEndText(value)
    else setSecondStartText(value)
  }

  function chooseOffset(value) {
    if (value === offset) return
    aiRequest.current?.abort()
    aiRequest.current = null
    setAsking(false)
    setSuggestions(null)
    setAiError('')
    setSaveError('')
    setOffset(value)
  }

  function updateTranslation(index, value) {
    setTranslations(previous => previous.map((text, position) => position === index ? value : text))
  }

  async function askAi() {
    if (!parts || aiRequest.current) return
    const request = new AbortController()
    aiRequest.current = request
    setAsking(true)
    setAiError('')
    setSuggestions(null)
    const position = song.lines.findIndex(item => item.id === line.id)
    try {
      const result = await translateSplitLyricWithAi({
        first: parts[0].text, second: parts[1].text,
        original_translation: (line.translation || '').slice(0, 1000),
        previous_line: song.lines[position - 1]?.text.slice(0, 500) || '',
        next_line: song.lines[position + 1]?.text.slice(0, 500) || '',
      }, request.signal)
      if (request.signal.aborted) return
      if (!result.first || !result.second) throw new Error('AI 未返回两句可用译文。')
      setSuggestions([result.first, result.second])
    } catch (error) { if (!request.signal.aborted) setAiError(error.message || '获取译文建议失败。') }
    finally {
      if (aiRequest.current === request) { aiRequest.current = null; setAsking(false) }
    }
  }

  function leave(action) {
    if (saving) return
    stopPreview()
    if (dirty) setLeaving(() => action)
    else action()
  }

  async function undoSplit() {
    if (!restoration?.ready || saving) return
    setSaving(true)
    setSaveError('')
    stopPreview()
    aiRequest.current?.abort()
    try { await onRestore() }
    catch (reason) { setSaveError(reason.message || '恢复原句失败，请重试。') }
    finally { setSaving(false) }
  }

  async function save(event) {
    event.preventDefault()
    if (!canSave || saving) return
    setSaving(true)
    setSaveError('')
    stopPreview()
    try { await onSave({ offset, firstEnd, secondStart, translations }) }
    catch (reason) { setSaveError(reason.message || '分句保存失败，请重试。') }
    finally { setSaving(false) }
  }

  const clamp = (value, fallback) => Math.min(bounds.max, Math.max(bounds.min, value == null ? fallback : Math.round(value * 1000)))
  const midpoint = bounds ? Math.round((bounds.min + bounds.max) / 2) : 0
  const firstMarker = bounds ? clamp(firstEnd, midpoint) : 0
  const secondMarker = bounds ? clamp(secondStart, midpoint) : 0
  const percent = value => (value - bounds.start * 1000) / ((bounds.end - bounds.start) * 1000) * 100 + '%'
  const validPoints = new Set(splitPoints.map(point => point.end))
  const labels = ['上句', '下句']

  return <div className="line-editor-backdrop" onClick={() => leave(onClose)}>
    <form ref={form} className="line-editor desktop-line-refresh lyric-split-editor" role="dialog" aria-modal="true" aria-labelledby="lyric-split-title"
      onClick={event => event.stopPropagation()} onSubmit={save} onKeyDown={event => {
        if (event.key !== 'Escape' || leaving || event.defaultPrevented) return
        event.preventDefault()
        if (confirmRestore) setConfirmRestore(false)
        else leave(onBack)
      }}>
      <header><div><small>{song.title}</small><h2 id="lyric-split-title">分句</h2></div>
        <button type="button" disabled={saving} onClick={() => leave(onClose)} aria-label="关闭分句"><X size={18}/></button>
      </header>
      <div className="line-editor-scroll lyric-split-scroll">
        {restoration && <section className="lyric-split-restore">
          <div className="lyric-split-section-head"><h3>恢复原句</h3>
            {!confirmRestore && <button type="button" disabled={!restoration.ready || saving} onClick={() => {
              stopPreview()
              setConfirmRestore(true)
            }}><RotateCcw size={14}/>撤销分句</button>}
          </div>
          {!restoration.ready && <p>请先恢复另一半的再次分句。若另一半已删除，可从原歌词或备份恢复。</p>}
          {confirmRestore && <>
            <p lang="ja">{restoration.record.original.text}</p>
            {restoration.record.original.translation && <p>{restoration.record.original.translation}</p>}
            <p>{formatLyricTime(restoration.record.original.start)} → {formatLyricTime(restoration.record.original.end) || '自动结束'}</p>
            <p>确认后，两段将合回这一句，拆分后对两段的修改会被替换。</p>
            <div className="lyric-split-restore-actions">
              <button type="button" disabled={saving} onClick={() => setConfirmRestore(false)}>取消恢复</button>
              <button type="button" disabled={saving} onClick={undoSplit}>{saving ? '正在恢复…' : '确认恢复原句'}</button>
            </div>
          </>}
        </section>}

        <section className="lyric-split-break">
          <h3>分句位置</h3>
          <p>点击两个字之间的竖线，选择从哪里断开。</p>
          <div className="lyric-split-characters" role="group" aria-label="分句位置" lang="ja">
            {graphemes.map((item, index) => <span className="lyric-split-character" key={item.start}><span>{item.text}</span>
              {validPoints.has(item.end) && <button type="button" aria-pressed={offset === item.end} disabled={saving}
                aria-label={`在「${item.text}」和「${graphemes[index + 1].text}」之间分句`} title="在此处分句" onClick={() => chooseOffset(item.end)}/>}
            </span>)}
          </div>
          {!parts && <p role="status">这一句需要能拆出两段非空歌词。</p>}
        </section>
        <section className="lyric-split-timing">
          <h3>试听与时间轴</h3>
          {bounds && <p>上方标记是上句结束，下方标记是下句开始。可拖动、点击时间轴或输入时间。</p>}
          {bounds ? <>
            <div className="lyric-split-timeline" style={{ '--split-first': percent(firstMarker), '--split-second': percent(secondMarker) }}>
              <div className="lyric-split-axis" onPointerDown={event => {
                if (saving || event.button !== 0 || event.target.tagName === 'INPUT') return
                const { left, width } = event.currentTarget.getBoundingClientRect()
                const value = Math.round(bounds.min + (event.clientX - left) / width * (bounds.max - bounds.min))
                const first = value <= firstMarker || Math.abs(value - firstMarker) < Math.abs(value - secondMarker)
                if (first) setBoundary(0, formatLyricTime(Math.max(bounds.min, Math.min(value, secondMarker)) / 1000))
                else setBoundary(1, formatLyricTime(Math.min(bounds.max, Math.max(value, firstMarker)) / 1000))
              }}>
                <div className="lyric-split-track" aria-hidden="true"/>
                <input className="lyric-split-first-marker" type="range" min={bounds.min} max={bounds.max} step={1} value={firstMarker}
                  aria-label="时间轴上句结束标记" title="拖动上句结束标记" aria-valuetext={formatLyricTime(firstMarker / 1000)} disabled={saving}
                  onChange={event => setBoundary(0, formatLyricTime(Math.min(event.target.valueAsNumber, secondMarker) / 1000))}/>
                <input className="lyric-split-second-marker" type="range" min={bounds.min} max={bounds.max} step={1} value={secondMarker}
                  aria-label="时间轴下句开始标记" title="拖动下句开始标记" aria-valuetext={formatLyricTime(secondMarker / 1000)} disabled={saving}
                  onChange={event => setBoundary(1, formatLyricTime(Math.max(event.target.valueAsNumber, firstMarker) / 1000))}/>
              </div>
              <div className="lyric-split-ends"><span>{formatLyricTime(bounds.start)} · 原句开始</span><span>{formatLyricTime(bounds.end)} · 原句结束</span></div>
            </div>
            <div className="lyric-split-markers">
              <label>上句结束<input value={firstEndText} disabled={saving} onChange={event => setBoundary(0, event.target.value)} placeholder="分:秒.毫秒"/></label>
              <label>下句开始<input value={secondStartText} disabled={saving} onChange={event => setBoundary(1, event.target.value)} placeholder="分:秒.毫秒"/></label>
            </div>
            {!validTime && <p className="line-editor-error" role="status">输入分:秒.毫秒。两个标记应在原句时间内，上句结束可以等于下句开始。</p>}
            {validTime && secondStart > firstEnd && <p>两句之间留空 {(secondStart - firstEnd).toFixed(3)} 秒。</p>}
            {!audioUrl && <p>这首歌没有本地音频，填写时间后仍可保存。</p>}
            {previewError && <p className="line-editor-error" role="alert">{previewError}</p>}
          </> : <p role="status">原句缺少可用的起止时间。请返回「起止时间」补全并保存后再分句。</p>}
          {audioUrl && <audio className="lyric-split-audio" ref={audio} src={audioUrl} preload="metadata"
            onPlaying={monitorPreview} onSeeked={monitorPreview} onTimeUpdate={monitorPreview} onEnded={stopPreview}/>}
        </section>
        {parts && <section className="lyric-split-translation">
          <div className="lyric-split-section-head"><h3>两句译文</h3><button type="button" disabled={saving || asking} onClick={askAi}>
            <Sparkles size={14}/>{asking ? '正在生成…' : 'AI 建议译文'}
          </button></div>
          {line.translation && <p>原句译文 · {line.translation}</p>}
          {aiError && <p className="line-editor-error" role="alert">{aiError}</p>}
          <div className="lyric-split-parts">
            {parts.map((part, index) => <section className="lyric-split-part" key={labels[index]}>
              <div className="lyric-split-section-head"><b>{labels[index]}</b><button type="button" disabled={!audioUrl || !validTime || saving} onClick={() => preview(index)}>
                {previewing === index ? <Square size={13}/> : <Play size={13}/>}
                {previewing === index ? '停止试听' : `试听${labels[index]}`}
              </button></div>
              <p lang="ja" className="lyric-split-original">{part.text}</p>
              <label>{labels[index]}译文<textarea value={translations[index]} maxLength={1000} disabled={saving}
                onChange={event => updateTranslation(index, event.target.value)} placeholder="可留空"/></label>
              {suggestions && <div className="lyric-split-suggestion"><p>{suggestions[index]}</p>
                <button type="button" disabled={saving} onClick={() => updateTranslation(index, suggestions[index])}>采用{labels[index]}建议</button>
              </div>}
            </section>)}
          </div>
        </section>}
      </div>
      {saveError && <p className="line-editor-error" role="alert">{saveError}</p>}
      <footer><button type="button" disabled={saving} onClick={() => leave(onBack)}>返回单句编辑</button>
        <button type="submit" disabled={!canSave || saving}>{saving ? '保存中…' : '确认分句并保存'}</button></footer>
      {leaving && <UnsavedChangesDialog title="分句修改尚未保存" busy={saving} canSave={canSave}
        onContinue={() => setLeaving(null)} onDiscard={leaving} onSave={() => { setLeaving(null); form.current.requestSubmit() }}/>}
    </form>
  </div>
}
