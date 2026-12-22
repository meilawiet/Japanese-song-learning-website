import { useEffect, useRef, useState } from 'react'
import { AudioLines, BookOpen, Languages, LoaderCircle, Pencil, Save, Sparkles, X } from 'lucide-react'
import { displayReading } from '../lib/readingDisplay'

export function DesktopSentenceAnalysis({ explanation, id }) {
  const { meaning, vocabulary, grammar, pronunciation_tip: tip } = explanation
  return <section className="sentence-inline-analysis study-analysis" id={id} aria-label="整句解析"
    onClick={event => event.stopPropagation()}>
    <div className="study-analysis-head">
      <h3><Sparkles size={15} />整句解析</h3>
      <small>AI 生成，仅供参考</small>
    </div>
    <p className="study-meaning">{meaning}</p>
    {(vocabulary?.length > 0 || grammar?.length > 0) && <div className="study-columns">
      {vocabulary?.length > 0 && <div>
        <h4><BookOpen size={14} />关键表达</h4>
        <dl className="study-terms">{vocabulary.map(({ surface, meaning }, index) =>
          <div key={index}><dt lang="ja">{surface}</dt><dd>{meaning}</dd></div>)}</dl>
      </div>}
      {grammar?.length > 0 && <div>
        <h4><Languages size={15} />语法与语境</h4>
        <ul>{grammar.map((point, index) => <li key={index}>{point}</li>)}</ul>
      </div>}
    </div>}
    {tip && <div className="study-tip"><h4><AudioLines size={15} />发音提示</h4><p>{tip}</p></div>}
  </section>
}

function WordExplanation({ result, readingStyle, standalone }) {
  const ref = useRef(null)
  useEffect(() => {
    if (!standalone) ref.current.scrollIntoView({ block: 'nearest' })
  }, [result, standalone])
  const reading = value => displayReading(value, readingStyle)
  return <section ref={ref} className="study-answer" aria-label="AI 语境讲解">
    {!standalone && <h3><Sparkles size={15} />AI 语境讲解</h3>}
    <div className="study-term">
      <strong lang="ja">{result.term}</strong>
      {result.reading && <span>{reading(result.reading)} · 本句推荐</span>}
      {result.part_of_speech && <small>{result.part_of_speech}</small>}
    </div>
    <dl className="study-fields">
      <div><dt>本句含义</dt><dd>{result.contextual_meaning || '未给出'}</dd></div>
      <div><dt>常用义</dt><dd>{result.common_meaning || '未给出'}</dd></div>
      {result.dictionary_form && <div><dt>词典形</dt><dd lang="ja">{result.dictionary_form}</dd></div>}
      {result.conjugation && <div><dt>变形</dt><dd>{result.conjugation}</dd></div>}
    </dl>
    {result.alternative_readings?.length > 0 && <>
      <h4>其他常见读音</h4>
      <dl className="study-terms">{result.alternative_readings.map((item, index) =>
        <div key={index}><dt>{reading(item.reading)}</dt><dd>{item.meaning || '常见异读'}
          {item.when_to_use && <p>{item.when_to_use}</p>}</dd></div>)}</dl>
    </>}
    {result.usages?.length > 0 && <><h4>用法</h4><ul>{result.usages.map((text, index) => <li key={index}>{text}</li>)}</ul></>}
    {result.learning_tip && <div className="study-tip"><h4>学习提示</h4><p>{result.learning_tip}</p></div>}
    {result.caution && <p className="study-caution"><b>注意</b> {result.caution}</p>}
    <small>AI 生成，仅供参考</small>
  </section>
}

function MeaningEditor({ meaning, onSave }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const editButton = useRef(null)
  function finish() {
    setEditing(false)
    editButton.current.focus()
  }
  return <div className="study-definition">
    <div>
      <h4>常用意思</h4>
      <button type="button" ref={editButton} aria-expanded={editing}
        onClick={() => { setDraft(meaning); setEditing(!editing) }}>
        <Pencil size={13} />{editing ? '取消' : meaning ? '修改释义' : '补充释义'}
      </button>
    </div>
    {editing ? <form onSubmit={event => {
      event.preventDefault()
      if (!draft.trim()) return
      onSave(draft.trim())
      finish()
    }}>
      <input autoFocus aria-label="常用意思" id="meaning-input" value={draft} placeholder="填写常用意思"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); finish() }
        }} />
      <button type="submit" disabled={!draft.trim()}><Save size={14} />保存意思</button>
    </form> : <p className="study-meaning">{meaning || '暂未收录'}</p>}
  </div>
}

export function DesktopWordDetails({ standalone, token, reading, readingStyle, meaning, onSave, line,
  busy, result, onExplain, onClose }) {
  const dialog = useRef(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={dialog} className="study-dialog" aria-labelledby="detail-title" aria-modal="true"
    onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="study-sheet">
      <div className="study-bar">
        <h2 id="detail-title">{standalone ? <><Sparkles size={17} />AI 语境讲解</> : <><BookOpen size={17} />词语详情</>}</h2>
        <button type="button" aria-label="关闭详情" onClick={onClose}><X size={18} /></button>
      </div>
      <div className="study-body">
        {!standalone && <>
          <div className="study-term">
            <strong lang="ja">{token.surface}</strong><span>{reading || '读音待校对'}</span>
            <small>{token.part_of_speech || '词素'}</small>
          </div>
          <MeaningEditor key={token.surface} meaning={meaning} onSave={onSave} />
          <dl className="study-forms">
            <div><dt>词典形</dt><dd lang="ja">{token.dictionary_form || token.surface}</dd></div>
            <div><dt>当前形式</dt><dd lang="ja">{token.surface}</dd></div>
            <div><dt>活用信息</dt><dd>{token.inflection_type || '无活用'} · {token.inflection_form || '基本形'}</dd></div>
          </dl>
          <section className="study-context">
            <div>
              <h4>歌词语境</h4>
              <button type="button" disabled={busy} onClick={async () => {
                setError('')
                const message = await onExplain()
                if (message) setError(message)
              }}>{busy ? <LoaderCircle className="spin" size={14} /> : <Sparkles size={14} />}
                {busy ? '讲解生成中…' : result ? '重新讲解' : 'AI 语境讲解'}</button>
            </div>
            <p lang="ja">{line.text}</p>
            {line.translation && <p>{line.translation}</p>}
            {error && <p role="alert">{error}</p>}
          </section>
        </>}
        {result && <WordExplanation result={result} readingStyle={readingStyle} standalone={standalone} />}
        {!standalone && token.examples?.length > 0 && <section className="study-examples">
          <h4>常见搭配</h4>
          <ul>{token.examples.map((text, index) => <li key={index}>{text}</li>)}</ul>
        </section>}
      </div>
    </div>
  </dialog>
}
