import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { REPEAT_COUNTS, REPEAT_GAPS, parseRepeatInput, readRepeat, saveRepeat } from '../lib/studyRepeat'

// 草稿只在确认后生效，返回、关闭、点遮罩都不会覆盖上次设置。
export default function StudyRepeatPanel({ transport, onClose }) {
  const { repeat, range } = transport.state
  // 原草稿只保存快捷项数值。自定义输入期间保留字符串，允许暂时清空或输入小数点。
  const [draft, setDraft] = useState(() => repeat || readRepeat())
  const [custom, setCustom] = useState(() => ({
    count: !REPEAT_COUNTS.includes(draft.count), gap: !REPEAT_GAPS.includes(draft.gap),
  }))
  const [inputs, setInputs] = useState(() => ({
    count: custom.count ? String(draft.count) : '', gap: custom.gap ? String(draft.gap) : '',
  }))
  const fields = useRef({})
  const pendingFocus = useRef(null)
  // 只有主动点自定义才弹键盘，再打开设置时保留预览。
  useLayoutEffect(() => {
    const field = fields.current[pendingFocus.current]
    if (field) { field.focus(); field.select() }
    pendingFocus.current = null
  }, [custom])
  const count = custom.count ? parseRepeatInput('count', inputs.count) : draft.count
  const gap = custom.gap ? parseRepeatInput('gap', inputs.gap) : draft.gap
  const invalid = count == null || gap == null
  const apply = () => {
    // 原 saveRepeat(draft) 和 transport.setRepeat(draft) 只接收快捷按钮。
    if (invalid) return
    saveRepeat({ count, gap })
    transport.setRepeat({ count, gap })
    onClose()
  }
  const target = range ? `第 ${range.startIndex + 1}～${range.endIndex + 1} 句整段` : '选中的一句'
  return <div className="study-options-backdrop unified-options-backdrop repeat-backdrop" onClick={onClose}>
    <section className="study-options unified-study-options study-repeat-panel" role="dialog" aria-modal="true" aria-label="循环跟读" onClick={event => event.stopPropagation()}>
      <header><h2>循环跟读</h2><button type="button" aria-label="关闭跟读设置" onClick={onClose}><X size={21} /></button></header>
      {[
        ['count', '循环次数', REPEAT_COUNTS, '遍'],
        ['gap', '句间停顿', REPEAT_GAPS, '秒'],
      ].map(([key, title, choices, unit]) => <div key={key} role="group" aria-label={title} className="repeat-setting">
        <section className="repeat-setting-label">
          <strong>{title}</strong>
          {custom[key] && <label>
            <input ref={field => { fields.current[key] = field }}
              type="text" inputMode={key === 'count' ? 'numeric' : 'decimal'} enterKeyHint="done"
              aria-label={'自定义' + title} placeholder={key === 'count' ? '2–99' : '0–60'}
              aria-invalid={(key === 'count' ? count : gap) == null}
              value={inputs[key]} onChange={event => {
                // 数值框即时统一小数点，保证输入和下方实际生效的预览一致。
                const text = event.target.value.normalize('NFKC').replace(/[,。]/g, '.')
                setInputs({ ...inputs, [key]: text })
              }}
              onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
            <span>{unit}</span>
          </label>}
        </section>
        <div>{choices.map(value => <button type="button" key={value}
          aria-pressed={!custom[key] && draft[key] === value} onClick={() => {
            setCustom({ ...custom, [key]: false })
            setDraft({ ...draft, [key]: value })
          }}>
          {value}{unit}
        </button>)}
          <button type="button" className="repeat-custom" aria-label={'自定义' + title}
            aria-pressed={custom[key]} onClick={() => {
              pendingFocus.current = key
              setCustom({ ...custom, [key]: true })
            }}>自定义</button>
        </div>
      </div>)}
      {invalid ? <p role="status">{count == null ? '请输入 2 到 99 之间的整数。' : '请输入 0 到 60 秒，最多一位小数。'}</p>
        : <p>{target}共播 {count} 遍，{gap ? `每遍之间留 ${gap} 秒跟读` : '中间不停顿'}。{transport.state.mode === 'continuous' ? '开启后切到逐句学习。' : ''}点歌词或播放键开始。</p>}
      <div className="repeat-actions">
        {repeat && <button type="button" onClick={() => { transport.setRepeat(null); onClose() }}>关闭跟读</button>}
        <button type="button" disabled={invalid} className="repeat-apply" onClick={apply}>{repeat ? '保存设置' : '开启跟读'}</button>
      </div>
    </section>
  </div>
}
