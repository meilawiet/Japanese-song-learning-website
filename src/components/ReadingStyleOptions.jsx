// 逐句和跟唱共用三种注音选项，选择后即时生效并由父层保存。
// 原签名没有 includeNone；统一学习页增加不注音，其他旧入口仍沿用三项。
// 原组件不区分语言；日语沿用全部选项，中文隐藏，其他语种提供自由标注。
const japaneseStyles = [['none', '不注音'], ['hiragana', '平假名'], ['romaji', '罗马音'], ['both', '双注音']]

// 两个入口绑定同一份全局偏好，修改时不向歌曲列表写入任何字段。
export function DefaultReadingSelect({ value, onChange, settings = false }) {
  return <label className={settings ? 'settings-field' : 'study-language-setting'}>
    <span>默认注音方式</span>
    <select aria-label="默认注音方式" value={value} onChange={event => onChange(event.target.value)}>
      {japaneseStyles.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>
    <small>只影响跟随默认的歌曲，单独设置的歌曲保持不变。</small>
  </label>
}

export default function ReadingStyleOptions({ readingStyle, onReadingStyle, name = 'study-reading', includeNone = false, language = 'ja', override, defaultStyle, onDefaultStyle }) {
  // 原 choices = includeNone ? [['none','不注音'],['hiragana','平假名'],['romaji','罗马音'],['both','双注音']] : [['hiragana','假名'],['romaji','罗马音'],['both','假名＋罗马音']]
  const choices = language !== 'ja' ? [['none','不注音'],['romaji','自定义注音']] : includeNone ? japaneseStyles : [['hiragana', '假名'], ['romaji', '罗马音'], ['both', '假名＋罗马音']]
  if (language === 'zh') return null
  // 原列表固定三项：[['hiragana', '假名'], ['romaji', '罗马音'], ['both', '假名＋罗马音']]。
  // 旧版 checked={readingStyle === value} 只显示最终效果，无法区分手动指定和跟随默认。
  const editable = Boolean(onDefaultStyle)
  // 切换歌词语种后，按该语种允许的显示方式勾选，不覆盖原本的日语偏好。
  const selected = editable && override == null ? null : readingStyle
  const fallback = choices.find(([value]) => value === defaultStyle)?.[1] || '不注音'
  return <>
    <fieldset><legend>{editable ? '本曲注音类型' : '注音类型'}</legend>
      {editable && <label style={{gridColumn: '1 / -1'}}>
        <input type="radio" name={name} value="inherit" checked={selected == null} onChange={() => onReadingStyle(null)} />
        跟随默认（{fallback}）
      </label>}
      {choices.map(([value, label]) => <label key={value}><input type="radio" name={name} value={value} checked={selected === value} onChange={() => onReadingStyle(value)} />{label}</label>)}
    </fieldset>
    {editable && <DefaultReadingSelect value={defaultStyle} onChange={onDefaultStyle} />}
  </>
}
