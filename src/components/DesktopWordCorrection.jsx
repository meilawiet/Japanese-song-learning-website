import { Check, ChevronDown, ChevronRight, Eye, EyeOff, Lightbulb, Plus, RotateCcw, Save } from 'lucide-react'
import { displayReading, lyricSurface } from '../lib/readingDisplay'

function SelectedLyric({ line, tokens, token }) {
  // Preserve the exact lyric, including whitespace and repeated words.
  const parts = tokens.map(lyricSurface)
  const at = tokens.indexOf(token)
  if (at < 0 || !parts[at] || parts.join('') !== line.text) return line.text
  return <>{parts.slice(0, at).join('')}<mark>{parts[at]}</mark>{parts.slice(at + 1).join('')}</>
}

export default function DesktopWordCorrection({ token, tokens, line, translation, reading, readingStyle, meaning,
  draft, onDraft, onSave, corrected, onReset, hidden, onToggleReading, reviewing, onReview, onDetails }) {
  return <div className="study-correction">
    <div className="word-main">
      <div className="study-term">
        <h3 lang="ja">{lyricSurface(token) || token.surface}</h3>
        {token.part_of_speech && <small>{token.part_of_speech}</small>}
      </div>
      <p className="study-pronunciation" lang={readingStyle === 'romaji' ? 'ja-Latn' : 'ja'}>{reading || '暂无词典读音'}</p>
      <div className="study-gloss">
        <p>{meaning || '常用意思待补充'}</p>
        <button className="detail-link" type="button" onClick={onDetails}>查看详情<ChevronRight size={14} /></button>
      </div>
    </div>
    <form className="reading-editor" onSubmit={event => { event.preventDefault(); onSave() }}>
      <div className="study-correction-row">
        <label htmlFor="study-kana">假名读音</label>
        {onToggleReading && <button type="button" onClick={onToggleReading}
          title={hidden ? '显示这个词的注音' : '隐藏这个词的注音'}>
          {hidden ? <Eye size={14} /> : <EyeOff size={14} />}{hidden ? '显示注音' : '隐藏注音'}
        </button>}
      </div>
      <input id="study-kana" lang="ja" value={draft} placeholder="输入平假名或片假名"
        onChange={event => onDraft(event.target.value)} />
      {readingStyle === 'romaji' && <small>罗马音预览　{displayReading(draft, 'romaji') || '请先输入假名'}</small>}
      <div className="study-correction-actions">
        <button type="submit" disabled={!draft.trim()}><Save size={14} />保存修正</button>
        {corrected && <button type="button" onClick={onReset}><RotateCcw size={14} />恢复初稿</button>}
      </div>
    </form>
    <section className="study-context">
      <div className="study-correction-row">
        <h4>所在句子</h4>
        <button type="button" aria-pressed={reviewing} onClick={onReview}>
          {reviewing ? <Check size={14} /> : <Plus size={14} />}{reviewing ? '已加入今日复习' : '加入今日复习'}
        </button>
      </div>
      <p lang="ja"><SelectedLyric line={line} tokens={tokens} token={token} /></p>
      {translation && <p>{translation}</p>}
    </section>
    <details className="study-guidance">
      <summary><Lightbulb size={15} />校对建议<ChevronDown size={15} /></summary>
      <p>对照原唱确认读音。遇到特殊唱法，可以输入实际唱出的假名并保存。拿不准时，把整句加入今日复习。</p>
    </details>
  </div>
}
