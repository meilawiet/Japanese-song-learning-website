// 本机回收站二级页复用设置导航与焦点管理。
import SongTrashPanel from './SongTrashPanel.jsx'
// 安卓2.0界面整合，旧实现注释对照见android-ui/legacy。
import { useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Database, Download, Eye, EyeOff, KeyRound, Languages, UserRound, LoaderCircle, Save, Upload, X } from 'lucide-react'
import { clearAiSettings, DEFAULT_AI_SETTINGS, loadAiSettings, loadAiSettingsFromDevice, saveAiSettings } from '../lib/aiSettings'
import { getAiStatus, testAiConnection } from '../lib/annotationApi'
import ProfilePanel from './ProfilePanel'
import { webSearchAvailable } from '../lib/mobileWebSearch'
import WebDavPanel from './WebDavPanel'
import {AboutPanel} from './AppUpdates'
import { ArrowLeft, BookOpen, ChevronRight, Info, Palette } from 'lucide-react'
import ThemePanel from './ThemePanel'
import ResourceSourcesPanel from './ResourceSourcesPanel'
import useModalScrollLock from '../lib/useModalScrollLock'
import LearningSettings,{AnkiSettingsPanel} from './LearningSettings'

export default function SettingsDialog({ onRestoreTrash, onClose, onExport, onRestore, onCloudExport, updates, backupBusy, backupError, readingStyle = 'hiragana', onReadingStyleChange, initialTab = 'data', initialDataTab = null, japaneseLevel, teachingMode, onTeachingModeChange }) {
  useModalScrollLock()
  // 原安卓默认直接打开数据管理；现在先显示五个纵向入口。
  // const [tab, setTab] = useState(Capacitor.isNativePlatform() && initialTab === 'reading' ? 'data' : initialTab)
  const [tab, setTab] = useState(Capacitor.isNativePlatform() ? initialTab||null : initialTab)
  // 数据管理先展示云备份与来源管理两个入口，再进入具体功能。
  // 原 useState(null) 只进目录。快捷入口也沿用 dataTab → tab → 关闭的返回链。
  const [dataTab, setDataTab] = useState(tab === 'data' ? initialDataTab : null)
  // 学习复习下单独打开 Anki 配置，返回时仍显示学习设置。
  const [ankiOpen,setAnkiOpen]=useState(false)
  const [draft, setDraft] = useState(loadAiSettings)
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [serverStatus, setServerStatus] = useState(null)
  const dialogRef = useRef(null)
  useEffect(() => { dialogRef.current?.focus() }, [tab, dataTab])
  const fileRef = useRef(null)
  const controllerRef = useRef(null)
  const isAndroid = Capacitor.isNativePlatform()
  // 原弹窗标题固定为“设置”；安卓进入子页面后改用当前分类名称，数据管理的二级页也显示自身名称。
  // const dialogTitle = '设置'
  // 原标题映射保留如下。
//   const dialogTitle = !isAndroid || !tab ? '设置' : tab === 'data' ? dataTab === 'webdav' ? 'WebDAV云备份' : dataTab === 'sources' ? '歌曲与歌词来源' : '数据管理' : ({ profile: '个人资料', learning:ankiOpen?'Anki 配置':'学习复习', ai: 'AI服务', theme: '主题设置', about: '关于' })[tab] || '设置'
  const dialogTitle = !isAndroid || !tab ? '设置' : tab === 'data' ? dataTab === 'trash' ? '歌曲回收站' : dataTab === 'webdav' ? 'WebDAV云备份' : dataTab === 'sources' ? '歌曲与歌词来源' : '数据管理' : ({ profile: '个人资料', learning:ankiOpen?'Anki 配置':'学习复习', ai: 'AI服务', theme: '主题设置', about: '关于' })[tab] || '设置'
  const closeRef = useRef(onClose)
  // 子页面返回设置目录，目录返回才关闭设置。
  // closeRef.current = onClose
  closeRef.current = () => {
    if (isAndroid && tab==='learning' && ankiOpen) setAnkiOpen(false)
    else if (isAndroid && tab==='data' && dataTab) setDataTab(null)
    else if (isAndroid && tab) setTab(null)
    else onClose()
  }
  useEffect(() => {
    if (!isAndroid || !tab) return undefined
    const back = event => { if(event.defaultPrevented)return;event.preventDefault();closeRef.current() }
    window.addEventListener('uta:navigate-back', back)
    return () => window.removeEventListener('uta:navigate-back', back)
  }, [isAndroid, tab])

  useEffect(() => {
    const previousFocus = document.activeElement
    // 原仅设置 body overflow；现在由共享滚动锁固定页面并恢复位置。
    // const previousOverflow = document.body.style.overflow
    // document.body.style.overflow = 'hidden'
    dialogRef.current?.focus()
    const controller = new AbortController()
    getAiStatus(controller.signal).then(setServerStatus).catch(() => {})
    // 手机从 Android Keystore 异步读取用户选择记住的 AI Key。
    if (isAndroid) loadAiSettingsFromDevice().then(setDraft).catch(() => setMessage({ kind: 'error', text: '无法读取手机保存的 AI Key，请重新填写。' }))
    function onKey(event) {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current() }
      if (event.key !== 'Tab') return
      const focusable = [...dialogRef.current.querySelectorAll('button, input, select, [tabindex="0"]')]
        .filter((element) => !element.disabled && element.getClientRects().length)
      const first = focusable[0], last = focusable.at(-1)
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
        event.preventDefault(); last?.focus()
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) {
        event.preventDefault(); first?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      controller.abort(); controllerRef.current?.abort()
      document.removeEventListener('keydown', onKey)
      // document.body.style.overflow = previousOverflow
      // 原 previousFocus?.focus() 可能在解锁后自动卷动背景，恢复焦点时保持页面位置。
      previousFocus?.focus({preventScroll:true})
    }
  }, [])

  function update(field, value) { setDraft((current) => ({ ...current, [field]: value })); setMessage(null) }
  function applyPreset(value) {
    const preset = value === 'deepseek'
      ? { name: 'DeepSeek', protocol: 'deepseek', base_url: 'https://api.deepseek.com', model: 'deepseek-flash' }
      : value === 'local'
        ? { name: '本地模型', protocol: 'openai-compatible', base_url: 'http://localhost:11434/v1', model: '' }
        : { name: '自定义服务', protocol: 'openai-compatible', base_url: '', model: '' }
    setDraft((current) => ({ ...current, ...preset, web_search_enabled:false, useServerDefault: false, api_key: '', rememberKey: false }))
    setMessage(null); setVisible(false)
  }

  async function save(event) {
    event.preventDefault()
    try {
      await saveAiSettings(draft)
      setMessage({ kind: 'success', text: '已保存，后续 AI 请求会使用此配置。已有解析会保留。' })
      setVisible(false)
    } catch { setMessage({ kind: 'error', text: '浏览器未能保存设置，请检查存储空间或浏览器权限。' }) }
  }

  async function test() {
    if (!dialogRef.current.querySelector('form').reportValidity()) return
    setBusy(true); setMessage(null)
    controllerRef.current = new AbortController()
    try {
      const result = await testAiConnection(draft, controllerRef.current.signal)
      setMessage({ kind: 'success', text: `连接成功：${result.provider} / ${result.model}，JSON 输出正常。配置尚未自动保存。` })
    } catch (error) {
      if (error.name !== 'AbortError') setMessage({ kind: 'error', text: error.message })
    } finally { setBusy(false) }
  }

  return <div className="settings-backdrop" onClick={onClose}>
    <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabIndex={-1} ref={dialogRef} onClick={(event) => event.stopPropagation()}>
      {/* 用户要求移除“管理学习数据，连接你的 AI 服务。”说明行；分类标题取代固定“设置”。 */}
      <header className="settings-heading">{tab&&<button type="button" className="settings-back" aria-label="返回设置上一级" onClick={()=>closeRef.current()}><ArrowLeft size={22}/></button>}<div><h2 id="settings-title">{dialogTitle}</h2></div><button type="button" className="settings-close" onClick={onClose} aria-label="关闭设置"><X size={21}/></button></header>{tab==='theme'&&<div id="demo-theme-preview-slot" className="demo-theme-preview-slot"/>}<div className="refined-settings-scroll">
      {/* 旧注音设置入口保留供电脑端使用；安卓将个人资料与其他分类放在同一行。 */}
      {/* 原横向分类栏保留供对照，安卓改为目录与子页面，网页继续使用旧分类栏。 */}
      {/* <div className="settings-tabs" aria-label="设置分类">{isAndroid ? <button className="profile-settings-tab" type="button" aria-pressed={tab === 'profile'} onClick={() => setTab('profile')}><UserRound size={17} /> 个人资料</button> : <button type="button" aria-pressed={tab === 'reading'} onClick={() => setTab('reading')}><Languages size={17} /> 注音显示</button>}<button type="button" aria-pressed={tab === 'data'} onClick={() => setTab('data')}><Database size={17} /> 数据管理</button><button type="button" aria-pressed={tab === 'ai'} onClick={() => setTab('ai')}><KeyRound size={17} /> AI 服务</button>{isAndroid && <button className="about-settings-tab" type="button" aria-pressed={tab === 'about'} onClick={()=>setTab('about')}>关于</button>}</div> */}
      {isAndroid ? !tab ? <nav className="settings-directory" aria-label="设置分类">{[['profile','个人资料',UserRound],['learning','学习复习',BookOpen],['data','数据管理',Database],['ai','AI服务',KeyRound],['theme','主题设置',Palette],['about','关于',Info]].map(([id,label,Icon]) => <button key={id} type="button" onClick={() => { setTab(id); dialogRef.current?.querySelector('.refined-settings-scroll')?.scrollTo({top:0}) }}><Icon size={22} /><span>{label}</span><ChevronRight size={20} /></button>)}</nav> : null : <div className="settings-tabs" aria-label="设置分类">{isAndroid ? <button className="profile-settings-tab" type="button" aria-pressed={tab === 'profile'} onClick={() => setTab('profile')}><UserRound size={17} /> 个人资料</button> : <button type="button" aria-pressed={tab === 'reading'} onClick={() => setTab('reading')}><Languages size={17} /> 注音显示</button>}<button type="button" aria-pressed={tab === 'data'} onClick={() => setTab('data')}><Database size={17} /> 数据管理</button><button type="button" aria-pressed={tab === 'ai'} onClick={() => setTab('ai')}><KeyRound size={17} /> AI 服务</button>{isAndroid && <button className="about-settings-tab" type="button" aria-pressed={tab === 'about'} onClick={()=>setTab('about')}>关于</button>}</div>}
      {/* 个人资料编辑集中在安卓设置页，主页头像只用于查看。 */}
      {/* 原独立个人资料按钮已移入上方分类栏。 */}
      {/* 安卓新增关于页，其他设置分类保持同一行。 */}
      {/* 将安卓默认注音透传至学习复习页。 */}
      {tab === null && isAndroid ? null : tab === 'theme' && isAndroid ? <ThemePanel /> : tab === 'about' && isAndroid ? <AboutPanel updates={updates}/> : tab === 'profile' && isAndroid ? <div className="settings-content"><ProfilePanel editable /></div> : tab === 'learning' && isAndroid ? ankiOpen ? <AnkiSettingsPanel /> : <LearningSettings readingStyle={readingStyle} onReadingStyleChange={onReadingStyleChange} japaneseLevel={japaneseLevel} teachingMode={teachingMode} onTeachingModeChange={onTeachingModeChange} onOpenAnki={()=>{setAnkiOpen(true);dialogRef.current?.querySelector('.refined-settings-scroll')?.scrollTo({top:0})}}/> : tab === 'reading' && !isAndroid ? <div className="settings-content">
        <h3>选择你习惯的注音</h3><p className="settings-description">切换后立即生效，并在当前浏览器保存。歌词原文不会改变。</p>
        <fieldset className="reading-style-options"><legend>注音方式</legend>
          <label><input type="radio" name="reading-style" value="hiragana" checked={readingStyle === 'hiragana'} onChange={() => onReadingStyleChange('hiragana')} /><span><b>平假名</b><small>夢 → ゆめ　·　学校 → がっこう</small></span></label>
          <label><input type="radio" name="reading-style" value="romaji" checked={readingStyle === 'romaji'} onChange={() => onReadingStyleChange('romaji')} /><span><b>罗马音</b><small>夢 → yume　·　学校 → gakkou</small></span></label>
        </fieldset>
        <p className="settings-note">歌词上方注音、下方读音行、逐句练习及词语读音会随之切换。罗马音根据现有读音在本地转换，不额外调用 AI；长音使用连续元音表示。校对时仍输入假名，旁边会显示罗马音预览，已有修正不会被改写。</p>
      </div> : tab === 'data' ? <div className="settings-content">
        {/* 安卓端按用户要求暂时移除网站导入导出入口；网页端保留原数据管理。 */}
        {!isAndroid && <>
        <h3>让学习记录随你同行</h3><p className="settings-description">备份网页导入的歌曲和音频，以及学习进度、读音修正、复习记录与 AI 解析。</p>
        <div className="settings-data-card"><div><h4>导出网站数据</h4><p>下载一个 .uta-backup 文件，留存备份或迁移到其他浏览器。</p></div><button type="button" onClick={onExport} disabled={Boolean(backupBusy)}>{backupBusy === 'export' ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />} 导出备份</button></div>
        <div className="settings-data-card"><div><h4>导入网站数据</h4><p>先预览备份内容，确认后覆盖当前浏览器的学习数据。</p></div><button type="button" onClick={() => fileRef.current?.click()} disabled={Boolean(backupBusy)}>{backupBusy === 'inspect' ? <LoaderCircle size={16} className="spin" /> : <Upload size={16} />} 导入备份</button><input ref={fileRef} type="file" accept=".uta-backup,application/octet-stream" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onRestore(file) }} /></div>
        {backupError && <p className="settings-message error" role="alert">{backupError}</p>}
        <p className="settings-note">API Key 不会包含在备份中。项目文件夹中的歌曲与音频需另行保留。导入新歌曲请前往歌曲库。</p>
        </>}
        {/* 安卓数据管理只保留完整的本机云备份。 */}
        {/* 原安卓数据页直接展示 WebDavPanel；现在先选择具体分类。 */}
        {/* {isAndroid && <WebDavPanel onCreateBackup={onCloudExport} onRestore={onRestore}/>} */}
        {/* 原数据管理入口（保留对照）：{isAndroid && (dataTab === 'webdav' ? <WebDavPanel onCreateBackup={onCloudExport} onRestore={onRestore}/> : dataTab === 'sources' ? <ResourceSourcesPanel/> : <nav className="settings-directory data-directory" aria-label="数据管理分类"><button type="button" onClick={()=>setDataTab('webdav')}><Database size={22}/><span>WebDAV 云同步</span><ChevronRight size={20}/></button><button type="button" onClick={()=>setDataTab('sources')}><Languages size={22}/><span>歌曲与歌词来源</span><ChevronRight size={20}/></button></nav>)} */}
        {/* 新增安卓本机回收站。 */}
        {isAndroid && (dataTab === 'trash' ? <SongTrashPanel onRestore={onRestoreTrash}/> : dataTab === 'webdav' ? <WebDavPanel onCreateBackup={onCloudExport} onRestore={onRestore}/> : dataTab === 'sources' ? <ResourceSourcesPanel/> : <nav className="settings-directory data-directory" aria-label="数据管理分类"><button type="button" onClick={()=>setDataTab('webdav')}><Database size={22}/><span>WebDAV 云同步</span><ChevronRight size={20}/></button><button type="button" onClick={()=>setDataTab('sources')}><Languages size={22}/><span>歌曲与歌词来源</span><ChevronRight size={20}/></button><button type="button" onClick={()=>setDataTab('trash')}><Database size={22}/><span>歌曲回收站</span><ChevronRight size={20}/></button></nav>)}
        {/* 安卓同样展示备份解析错误，避免下载完成但预览失败时没有任何反馈。 */}
        {isAndroid && dataTab === 'webdav' && backupError && <p className="settings-message error" role="alert">{backupError}</p>}
      </div> : <form className="settings-content" onSubmit={save}>
        {/* 原「AI 服务」页的讲解预设已移到「学习复习」，服务连接和密钥留在此页。 */}
        <fieldset disabled={busy} className="settings-fields">
          {!isAndroid && <label className="settings-checkbox"><input type="checkbox" checked={draft.useServerDefault} onChange={(event) => update('useServerDefault', event.target.checked)} /> 使用服务端默认配置</label>}
          {!isAndroid && draft.useServerDefault ? <div className="settings-server-note"><b>{serverStatus?.configured ? `${serverStatus.provider} · ${serverStatus.model}` : '服务端默认配置'}</b><p>{serverStatus === null ? '无法确认服务状态，可点击测试连接。' : serverStatus.configured ? '已检测到服务端密钥，可以直接测试和使用。密钥不会返回浏览器。' : '服务端尚未配置密钥，请取消上方勾选并填写自己的服务。'}</p></div> : <>
            <div className="settings-presets"><span>快速填写</span><button type="button" onClick={() => applyPreset('deepseek')}>DeepSeek</button><button type="button" onClick={() => applyPreset('custom')}>其他兼容服务</button>{!isAndroid && <button type="button" onClick={() => applyPreset('local')}>本地服务</button>}</div>
            <div className="settings-grid"><label>供应商名称<input required maxLength={80} value={draft.name} onChange={(event) => update('name', event.target.value)} placeholder="例如：我的 AI 服务" /></label><label>接口类型<select value={draft.protocol} onChange={(event) => update('protocol', event.target.value)}><option value="openai-compatible">OpenAI 兼容</option><option value="deepseek">DeepSeek</option></select></label></div>
            <label className="settings-field">API 地址<input required type="url" maxLength={2048} value={draft.base_url} onChange={(event) => { update('base_url', event.target.value); if (!webSearchAvailable(event.target.value)) update('web_search_enabled',false); if (draft.api_key) update('api_key', '') }} placeholder="https://api.example.com/v1" /></label><p className="settings-hint">填写基础地址或完整的 /chat/completions 地址。支持 HTTPS，以及局域网 IP 的 HTTP 地址。手机不能使用电脑的 localhost；更换地址会清空密钥。</p>
            <label className="settings-field">API Key<span className="settings-secret"><input type={visible ? 'text' : 'password'} autoComplete="off" spellCheck={false} maxLength={4096} value={draft.api_key} onChange={(event) => update('api_key', event.target.value)} placeholder="无需鉴权的服务可留空" /><button type="button" aria-label={visible ? '隐藏 API Key' : '显示 API Key'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>
            <label className="settings-field">模型名称<input required maxLength={160} value={draft.model} onChange={(event) => update('model', event.target.value)} placeholder="填写供应商提供的模型 ID" /></label>
            <label className="settings-checkbox"><input type="checkbox" checked={draft.json_mode} onChange={(event) => update('json_mode', event.target.checked)} /> 启用 JSON 输出模式</label><p className="settings-hint">若兼容服务不支持此参数，可关闭；模型仍需能返回 JSON。</p>
            {/* 只对已适配的官方服务开放，明确标注费用和问 AI 的使用范围。 */}
            {isAndroid && <><label className="settings-checkbox"><input type="checkbox" name="web-search" checked={Boolean(draft.web_search_enabled)} disabled={!webSearchAvailable(draft.base_url)} onChange={event=>update('web_search_enabled',event.target.checked)}/>启用联网查询</label><p className="settings-hint">联网查询可能产生更多费用，包括额外模型调用与搜索费用。用于“问 AI”，由模型判断是否搜索；目前支持 DeepSeek 官方接口。</p></>}
            <label className="settings-checkbox"><input type="checkbox" checked={draft.rememberKey} onChange={(event) => update('rememberKey', event.target.checked)} /> {isAndroid ? '在这部手机上记住 API Key' : '在此浏览器记住 API Key'}</label><p className="settings-hint">{isAndroid ? '勾选后由 Android 系统加密保存；不勾选时仅在本次应用会话中使用。' : '默认仅在当前标签页会话保存。勾选后会明文保存在此浏览器，请只在自己的设备上使用。'}</p>
          </>}
        </fieldset>
        <p className="settings-note">{isAndroid ? '手机直接连接你配置的 AI 服务，不需要电脑开机。测试连接会发送一条短测试文本；词句解析会发送对应歌词文字，可能产生费用。' : '测试连接会发送一条短测试文本，可能产生少量费用。使用 AI 功能时，歌词经网站后端发送到你配置的服务。当前支持 Chat Completions 兼容接口。'}</p>
        {message && <p className={`settings-message ${message.kind}`} role="status">{message.text}</p>}
        <div className="settings-form-actions"><button type="button" disabled={busy} onClick={async () => { try { await clearAiSettings(); setDraft({ ...DEFAULT_AI_SETTINGS }); setVisible(false); setMessage({ kind: 'success', text: isAndroid ? '已清除手机中的 AI 配置与密钥。' : '已清除浏览器中的 AI 配置与密钥，恢复服务端默认配置。' }) } catch { setMessage({ kind: 'error', text: '无法清除 AI 配置。' }) } }}>清除配置</button><span /><button type="button" disabled={busy} onClick={test}>{busy && <LoaderCircle size={15} className="spin" />}{busy ? '测试中…' : '测试连接'}</button><button type="submit" disabled={busy} className="settings-primary"><Save size={15} /> 保存设置</button></div>
      </form>}
</div>    </section>
  </div>
}
