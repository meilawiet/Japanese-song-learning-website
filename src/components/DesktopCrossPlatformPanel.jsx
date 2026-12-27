import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { deviceLabel, historyPlan, setPinned, nutstoreMode, isNutstore } from '../lib/desktopHistory.js'
import { autoClean, runDesktopSync } from '../lib/useDesktopSync.js'
import { acceptSnapshot } from '../lib/desktopSync.js'
import { useSettingsValidation } from './SettingsValidation'
import { Cloud, Download, Eye, EyeOff, FolderOpen, LoaderCircle, RefreshCw, Save, Upload, X } from 'lucide-react'
import { otherSources, deleteSelectedSnapshots, cleanDesktopHistory, digestAudio, listCrossPlatformSnapshots, uploadCrossPlatformSnapshot, previewCrossPlatformSnapshot, downloadPendingAudio, normalizedWebDav, tryStartDesktopWebDavOperation } from '../lib/desktopCrossPlatform.js'
import { loadLocalSongs } from '../lib/localSongStore.js'
import { importCloudSongs } from '../lib/desktopCloudSongImport.js'
import { useDesktopUnsavedDraft } from '../lib/useDesktopUnsavedDraft.js'
import '../crossPlatform.css'

const emptyConfig = { url: '', username: '', password: '', autoUpload: false, mode: "manual", auto:false, startup:false, syncSeconds:86400, autoPrune:false, keepRecent:10, compact:false }
const transferPhases = { upload: '正在上传文件', download: '正在下载文件', confirmed: '服务器已确认文件' }
function readableBytes(value) {
  if (!Number.isFinite(value) || value < 0) return '大小未知'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`
  return `${(value / 1024 / 1024).toFixed(1)} MiB`
}
function dateLabel(value, fallback) {
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString('zh-CN') : fallback
}

function OtherSnapshots({files,config,disabled,onDelete}) {
  const groups=otherSources(files,config)
  const [source,setSource]=useState('')
  const [selected,setSelected]=useState([])
  const items=groups.get(source)||[]
  if(!groups.size)return null
  return <details className="sync-other">
    <summary>旧版与其他设备备份</summary>
    <p className="cross-platform-warning">永久删除后，所有设备都会失去对应的云端恢复点。这里看不到其他设备的保留标记。旧版文件无法确定来源。</p>
    <label>选择来源<select disabled={disabled} value={source} onChange={e=>{setSource(e.target.value);setSelected([])}}>
      <option value="">请选择一个来源</option>
      {[...groups].map(([id,rows])=><option key={id} value={id}>{id==='legacy'?'旧版':deviceLabel(rows[0].name,'')} · {rows.length} 份</option>)}
    </select></label>
    {items.map(({name,size,modified},i)=><label key={name} className="cross-platform-checkbox">
      <input type="checkbox" disabled={disabled} checked={selected.includes(name)}
        onChange={e=>setSelected(e.target.checked?[...selected,name]:selected.filter(n=>n!==name))}/>
      {i===0?'最新可选 · ':''}{dateLabel(modified,name)} · {name.startsWith('UTA4-')?'v4':'v3'} · {readableBytes(size)} · {name.slice(-19,-11)}
    </label>)}
    <button type="button" disabled={disabled||!selected.length} onClick={()=>{
      const names=selected.slice()
      setSelected([])
      onDelete(source,names)
    }}>核对所选备份（{selected.length}）</button>
  </details>
}

export default function DesktopCrossPlatformPanel({ ref, onCollect, onRestore, onAudioReady, onSongsUploaded, autoUploadStatus, pendingUploads, onBusyChange, externalBusy = false }) {
  const [config, setConfig] = useState(emptyConfig)
  const [savedConfig, setSavedConfig] = useState(emptyConfig)
  const mode=config.autoUpload?'legacy':config.mode
  const notify=()=>window.dispatchEvent(new Event('uta:sync-state'))
  const configFields = useRef(null)
  const validation = useSettingsValidation()
  const [loading, setLoading] = useState(true)
  const [visible, setVisible] = useState(false)
  const [includeKey, setIncludeKey] = useState(false)
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [files, setFiles] = useState(null)
  const [preview, setPreview] = useState(null)
  const [aiPolicy, setAiPolicy] = useState('keep')
  const [pending, setPending] = useState([])
  const [recovery, setRecovery] = useState(null)
  const alive = useRef(true)
  const operation = useRef(null)
  const busyChange = useRef(onBusyChange)
  const committing = useRef(false)
  busyChange.current = onBusyChange
  const autoBusy = ['checking', 'uploading'].includes(autoUploadStatus?.phase)
  const disabled = loading || Boolean(busy) || externalBusy || autoBusy
  const configDirty = !loading && JSON.stringify(config) !== JSON.stringify(savedConfig)
  useDesktopUnsavedDraft('cross-platform-transfer', Boolean(busy))
  useDesktopUnsavedDraft('cross-platform-config', configDirty)
  useImperativeHandle(ref, () => ({ dirty: configDirty, busy: Boolean(busy), save: saveConfig }))

  async function refreshPending() {
    const songs = await loadLocalSongs()
    if (alive.current) {
      setPending(songs.filter(song => song.cloudPending))
    }
  }
  useEffect(() => {
    alive.current = true
    const desktop = window.utaDesktop
    let disposed = false
    let timer
    async function loadConfig() {
      const release = tryStartDesktopWebDavOperation()
      if (!release) { timer = setTimeout(loadConfig, 300); return }
      try {
        const saved = await desktop.webDav('load')
        const interrupted = await desktop.webDav('recoveryStatus')
        await refreshPending()
        if (!disposed) {
          const value = { ...emptyConfig, ...saved, autoUpload:Boolean(saved.url && saved.autoUpload) }
          setConfig(value); setSavedConfig(value); setRecovery(interrupted)
        }
      } catch (failure) {
        if (!disposed) setError(failure.message || '无法读取跨端互通配置，请重新填写。')
      } finally {
        release()
        if (!disposed) setLoading(false)
      }
    }
    void loadConfig()
    const unsubscribe = desktop.onWebDavProgress?.(event => {
      if (alive.current && operation.current && !committing.current) setStatus(previous => ({ ...previous, ...event, phase: transferPhases[event.phase] || event.phase }))
    })
    return () => {
      disposed = true
      clearTimeout(timer)
      alive.current = false
      unsubscribe?.()
      operation.current?.abort()
      if (operation.current && !committing.current) void desktop.webDav('cancel').catch(() => {})
      busyChange.current?.(false)
    }
  }, [])
  useEffect(() => { if (preview) document.querySelector('.cross-platform-preview')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [preview])

  function update(field, value) {
    validation.clear()
    setConfig(previous => ({ ...previous, [field]: value,
      ...(field==='url'?{nutstorePrune:isNutstore(savedConfig)?savedConfig.nutstorePrune:undefined}:{}),
      ...(field==='mode'?{auto:value!=='manual',autoUpload:false}:{}),
      ...(['username','url'].includes(field)?{autoUpload:false,auto:false,mode:'manual',autoPrune:false}:{}) }))
    setFiles(null); setPreview(null); setError(''); setMessage('')
  }
  const report = value => {
    if (value.committing || value.phase?.includes('恢复学习资料')) committing.current = true
    if (alive.current) setStatus(previous => ({ ...previous, ...value }))
  }
  async function run(label, work) {
    // A synchronous guard closes the double-click gap before React paints busy.
    if (operation.current || disabled) return false
    const release = tryStartDesktopWebDavOperation()
    if (!release) return false
    const controller = new AbortController()
    operation.current = controller
    committing.current = false
    setBusy(label); setError(''); setMessage(''); setStatus({ phase: label })
    busyChange.current?.(true)
    try {
      await work({ signal: controller.signal, report })
      return alive.current && !controller.signal.aborted
    } catch (failure) {
      if (alive.current) {
        if (controller.signal.aborted || failure.name === 'AbortError') setMessage(
          label.includes('清理')||label.includes('所选备份')?'清理已停止。已删除的文件无法撤销，请刷新列表核对。':'操作已取消。已上传的附件会保留，重试时可复用。')
        else setError(failure.message || '操作失败，请检查连接后重试。')
      }
      return false
    } finally {
      release()
      operation.current = null
      committing.current = false
      busyChange.current?.(false)
      if (alive.current) { setBusy(''); setStatus(null) }
    }
  }
  function validateConfig() {
    return validation.validate(configFields.current, input => {
      if (input.name !== 'cross-webdav-url') return undefined
      const url = URL.canParse(input.value) ? new URL(input.value) : null
      if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
        return '请输入 HTTPS 目录地址，地址中不要包含凭据、查询参数或片段。'
      }
    })
  }
  function saveConfig() {
    if (disabled || !validateConfig()) return false
    if(config.auto && !window.confirm('允许按所选方式自动上传歌曲、学习进度、个人资料、对话和 AI 配置到 '+new URL(config.url).host+'？不含 API Key。')) return false
    if(config.autoPrune && (!savedConfig.autoPrune || (risk&&!nutstoreMode(savedConfig))) && !window.confirm(risk+'启用自动清理？只有新备份已回读校验后才会清理本机超出保留范围的历史快照。每次最多删除 10 份，删除后无法撤销。'))return false
    const payload={...config}
    if(config.autoUpload){delete payload.auto;delete payload.mode}
    return run('保存连接配置', async () => {
      committing.current = true
      const saved = await window.utaDesktop.webDav('save', payload)
      window.dispatchEvent(new Event('uta:desktop-webdav-settings'))
      if (alive.current) {
        const value = { ...config, ...saved }
        setConfig(value); setSavedConfig(value); setVisible(false); setMessage('连接配置已保存。')
      }
    })
  }
  function testConfig() {
    if (disabled || !validateConfig()) return
    void run('测试连接', options => readFiles(options, configDirty
      ? '连接成功，已读取云目录。当前修改尚未保存。'
      : '连接成功，已读取云目录。当前配置已保存。'))
  }
  function cancel() {
    if (committing.current) return
    operation.current?.abort()
    void window.utaDesktop.webDav('cancel').catch(() => {})
  }
  async function readFiles(options, successText) {
    const result = await listCrossPlatformSnapshots(config, options.signal)
    if (alive.current) { setFiles(result); setMessage(successText) }
  }
  async function showPreview(inspection,options){
    const summary=await importCloudSongs(inspection,{preview:true,signal:options.signal,digest:blob=>digestAudio(blob,options.signal)})
    options.signal.throwIfAborted()
    if(alive.current){setPreview({...inspection,summary});setAiPolicy('keep')}
  }
  function sync(reviewOnly) {
    if(!reviewOnly && mode==='legacy' && !window.confirm('立即同步可能上传完整歌曲库、学习资料、个人资料、对话和 AI 配置（不含密钥）。仅检查新歌请使用“查看变更”。继续吗？'))return
    setPreview(null)
    void run('检查云端',async options=>{
      try {
        const result=await runDesktopSync(savedConfig,onCollect,{...options,reviewOnly})
        options.signal.throwIfAborted()
        setMessage(result.result)
        if(result.inspection){
          await refreshPending()
          await showPreview({...result.inspection,syncKey:result.pending.key},options)
        }
      } finally {notify()}
    })
  }
  function accept(){
    if(preview.syncKey && acceptSnapshot(savedConfig,preview.syncKey)){
      setPreview(null)
      notify()
    }
  }
  const history=files && config.url ? historyPlan(files,config,localStorage) : null
  const targets=history?.remove||[]
  const risk=nutstoreMode(config)?'坚果云无引号版本仅在删除前复核，同名文件若在复核后被替换，可能误删。':''
  const usage=files?.usage
  const targetSize=targets.reduce((n,x)=>n+x.size,0)
  function clean(){
    if(!targets.length || configDirty || disabled)return
    if(!window.confirm(risk+'将从云端永久删除本机的 '+targets.length+' 份历史快照，共 '+readableBytes(targetSize)+'。独立音频和其他设备的文件不受影响。确认删除？'))return
    void run('核对备份并清理',async ({signal})=>{
      try{
        const count=await cleanDesktopHistory(savedConfig,{signal,expected:targets,requiredLatest:history.latest.name})
        setMessage('已清理 '+count+' 份本机历史快照。')
      }finally{
        setFiles(null)
        if(!signal.aborted)setFiles(await listCrossPlatformSnapshots(savedConfig,signal,false))
      }
    })
  }
  function deleteOther(source,names){
    if(disabled||configDirty||recovery||!names.length)return
    if(!window.confirm('请核对以下云端快照：\n'+names.join('\n')))return
    if(!window.confirm(risk+'永久删除这 '+names.length+' 份备份？所有设备都将失去这些恢复点，无法撤销。'))return
    void run('逐份核对所选备份',async options=>{
      try{
        const count=await deleteSelectedSnapshots(savedConfig,files,source,names,options.signal)
        setMessage('已确认删除 '+count+' 份所选备份。')
      }finally{
        setFiles(null)
        if(!options.signal.aborted)setFiles(await listCrossPlatformSnapshots(savedConfig,options.signal,false))
      }
    })
  }
  function upload() {
    if(!validateConfig() || !window.confirm('向 '+new URL(config.url).host+' 单独上传歌曲、学习资料、个人资料、对话及 AI 配置？'+(includeKey?'包含 API Key。':'不含 API Key。')+(savedConfig.autoPrune && !configDirty?'校验成功后将按保留规则自动清理。':'将保留历史备份。'))) return
    void run('准备本机快照', async options => {
      normalizedWebDav(config)
      if (includeKey && !window.confirm('本次上传将包含可直接读取的 AI API Key。拿到云文件的人可以使用它消费账户余额。确定上传密钥吗？')) return
      const data = await onCollect(includeKey)
      options.signal.throwIfAborted()
      const result = await uploadCrossPlatformSnapshot(config, data, options)
      const cleaned=configDirty || result.resumed ? '' : await autoClean(savedConfig,result.name,()=>!options.signal.aborted,options.signal)
      notify()
      if (normalizedWebDav(config).url === savedConfig.url && config.username === savedConfig.username) {
        const ids = data.songs.filter(song => song.desktopCloudUploadPending).map(song => song.id)
        if (ids.length) {
          try { await onSongsUploaded(ids) }
          catch { if (alive.current) setError('快照已上传，本机自动上传队列尚未更新。') }
        }
      }
      if (alive.current) setMessage(`快照已上传（${result.name.startsWith('UTA4-')?'v4':'v3'}）：${result.songs} 首歌曲，新增 ${result.uploaded} 份音频，复用 ${result.reused} 份音频，本次共上传 ${readableBytes(result.totalBytes||0)}。${includeKey ? '本次包含 API Key。' : '未包含 API Key。'}${cleaned}`)
      // Publishing succeeded even if a later directory refresh fails.
      try { const resultFiles = await listCrossPlatformSnapshots(config, options.signal); if (alive.current) setFiles(resultFiles) }
      catch (failure) { if (!options.signal.aborted && alive.current) setError(`快照已上传，但列表刷新失败：${failure.message || '请重新刷新列表。'}`) }
    })
  }
  async function checkPreview(options){
    const file=preview.cloudFile
    const fresh=await previewCrossPlatformSnapshot(config,preview.snapshotName,options)
    if(!file?.sha256||fresh.cloudFile.sha256!==file.sha256||fresh.origin!==preview.origin){
      setPreview(null)
      throw Error('云端快照已变化，请刷新后重新预览。')
    }
    options.signal.throwIfAborted()
  }
  function addSongs() {
    if(!preview || disabled || recovery) return
    void run('准备添加新歌',async options=>{
      await checkPreview(options)
      const result=await onRestore(preview,{mode:'add',merge:false,expected:preview.summary,...options})
      accept()
      if(alive.current){
        setMessage('已添加 '+result.records.length+' 首新歌，跳过 '+result.skipped+' 首已有或待核对歌曲。')
        setPreview(null)
      }
      await refreshPending()
    })
  }
  function restore() {
    if (!preview || disabled || recovery || preview.extras.scope === 'new-songs') return
    const aiNote = aiPolicy === 'snapshot' && preview.extras.ai && !preview.extras.ai.api_key ? '\n快照没有 AI Key，所选恢复方式会清空本机 AI Key。' : ''
    if (!window.confirm(`将用此快照整体替换本机导入歌曲、学习记录、个人资料和对话，不会合并两端修改。程序会先保存本机恢复点。${aiNote}\n确定恢复吗？`)) return
    void run('准备恢复', async options => {
      await checkPreview(options)
      const result = await onRestore(preview, { aiPolicy, ...options })
      if (alive.current) {
        setPreview(null)
        setMessage(`恢复已完成。${result?.pending ? `另有 ${result.pending} 首歌曲的音频可按需下载。` : '已有音频可继续使用。'}`)
      }
      await refreshPending()
    })
  }

  const previewSongs = preview?.catalogSongs || []
  const summary=preview?.summary
  const newSongs=previewSongs.filter(s=>summary.ids.includes(s.id))
  const similar=summary?.conflicts.map(c=>c.id)||[]
  const newSongIds = new Set(newSongs.map(song => song.id))
  const pendingNewSongs = newSongs.filter(song => song.cloudPending).length
  const percentage = status?.total > 0 ? Math.max(0, Math.min(100, Math.round(status.done / status.total * 100))) : null

  return <section className="settings-content cross-platform-panel" aria-label="跨端互通设置">
    <div className="cross-platform-title"><Cloud size={22}/><div><h3>云同步</h3><p className="settings-description">让 Windows 与安卓通过同一 WebDAV 目录交换歌曲和学习资料。</p></div></div>
    <section className="cross-platform-upload">
      <h4>{mode==='legacy'?'仅自动上传新歌':autoUploadStatus?.label || '手动同步'}</h4>
      {autoUploadStatus?.retryAt>Date.now() && mode!=='manual' && <p>计划重试　{new Date(autoUploadStatus.retryAt).toLocaleTimeString()}</p>}
      <small>上次检查　{autoUploadStatus?.last?new Date(autoUploadStatus.last).toLocaleString():'暂无记录'}</small>
      <p>日常同步只添加新歌，保留本机已有歌曲和学习记录。已确认的同曲会自动跳过，疑似重复或音频冲突时请先核对。</p>
      {autoUploadStatus?.pending && <p className="cross-platform-warning">
        {autoUploadStatus.pending.identityChecked===true
          ? <>新歌 {autoUploadStatus.pending.count} 首，需核对 {autoUploadStatus.pending.similar} 首。</>
          : '待重新识别同曲。'}
        请点击「查看变更」核对。{config.auto?'自动上传已暂停。':''}
      </p>}
      <div className="cross-platform-actions">
        <button type="button" className="cross-platform-primary" disabled={disabled||!!recovery||configDirty||!savedConfig.url} onClick={()=>sync(false)}>立即同步</button>
        <button type="button" disabled={disabled||!!recovery||configDirty||!savedConfig.url} onClick={()=>sync(true)}>查看变更</button>
        <button type="button" onClick={()=>document.querySelector('.cross-platform-snapshots')?.scrollIntoView()}>历史备份</button>
      </div>
      {!!autoUploadStatus?.log?.length && <details><summary>最近同步记录</summary>{autoUploadStatus.log.map((x,i)=><p key={i}>{new Date(x.at).toLocaleString()}　{x.result}</p>)}</details>}
    </section>
    {recovery && <div className="cross-platform-recovery" role="alert"><b>上次恢复可能中断</b><p>请先核对本机数据。恢复前的资料保存在 {recovery.name}，需要时可从“数据管理”导入此恢复点。</p><button type="button" disabled={disabled} onClick={() => window.utaDesktop.openRestoreSnapshots().catch(failure => setError(failure.message))}><FolderOpen size={15}/> 打开恢复点文件夹</button></div>}

    <fieldset ref={configFields} className="cross-platform-config" disabled={disabled}>
      <legend>连接自己的 WebDAV</legend>
      <p className="settings-save-state" role="status">{loading ? '读取中…' : busy === '保存连接配置' ? '保存中…' : configDirty ? '未保存 · 可先测试连接' : savedConfig.url ? '已保存' : '尚未配置'}</p>
      {validation.summary}
      <label>服务器目录<input {...validation.field('dav-url', '服务器目录')} required name="cross-webdav-url" type="url" autoComplete="off" spellCheck={false} placeholder="https://example.com/dav/UTA/" value={config.url} onChange={event => update('url', event.target.value)}/>{validation.message('dav-url')}</label>
      <label>账号<input {...validation.field('dav-user', '账号')} required maxLength={1024} name="cross-webdav-username" type="text" autoComplete="off" spellCheck={false} value={config.username} onChange={event => update('username', event.target.value)}/>{validation.message('dav-user')}</label>
      <label className="cross-platform-password">应用密码<span><input {...validation.field('dav-password', '应用密码')} required maxLength={4096} name="cross-webdav-password" type={visible ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} value={config.password} onChange={event => update('password', event.target.value)}/><button type="button" aria-label={visible ? '隐藏 WebDAV 密码' : '显示 WebDAV 密码'} onClick={() => setVisible(value => !value)}>{visible ? <EyeOff size={17}/> : <Eye size={17}/>}</button></span>{validation.message('dav-password')}</label>
      <p className="settings-note">请使用 HTTPS，并让两端填写同一目录。应用密码保存在本机 Windows 加密存储中，不会写入云快照。</p>
      <label>同步方式<select value={mode} onChange={e=>update('mode',e.target.value)}>
        {mode==='legacy' && <option value="legacy">旧版 · 仅自动上传新歌</option>}
        <option value="manual">手动同步</option><option value="realtime">实时同步</option><option value="scheduled">定时同步</option>
      </select></label>
      {mode==='legacy' && <p>保留原有上传范围。选择新的同步方式并保存后生效。</p>}
      {mode==='realtime' && <small>最后一次编辑 15 秒后同步，空闲时每 10 分钟检查。隐藏窗口时暂停。</small>}
      {mode==='scheduled' && <label>间隔秒数（0 暂停）<input type="number" min="0" max="2147483" step="1" required value={config.syncSeconds} onChange={e=>update('syncSeconds',e.target.value===''?'':Number(e.target.value))}/></label>}
      {config.auto && <label className="cross-platform-checkbox"><input type="checkbox" checked={config.startup} onChange={e=>update('startup',e.target.checked)}/>启动时立即检查</label>}
      <label className="cross-platform-checkbox"><input type="checkbox" checked={config.compact} disabled={mode==='legacy'} onChange={e=>update('compact',e.target.checked)}/>上传精简快照 v4</label>
      <p>{config.compact?'目录、封面和头像单独保存，迁移时请保留整个云目录。旧客户端需要关闭精简后重新上传。':'上传兼容快照 v3。可读取 v3 和 v4，开启精简后可复用目录与图片。'}</p>
      {mode!=='legacy' && <details className="sync-retention">
        <summary>备份保留设置 · {config.autoPrune?'自动清理已开启':'自动清理已关闭'}</summary>
        <label>至少保留最近 <input type="number" min="1" max="100" required step="1" value={config.keepRecent}
          onChange={e=>update('keepRecent',e.target.value===''?'':Number(e.target.value))}/> 份本机快照</label>
        <p>始终保留每种格式最新的已验证本机快照和所有标记保留的快照。{!risk&&'另保留近 7 天每日、近 30 天每周的最新一份，按 UTC 计算。'}</p>
        {isNutstore(config)&&<label className="cross-platform-checkbox"><input type="checkbox" checked={nutstoreMode(config)} onChange={e=>update('nutstorePrune',e.target.checked)}/>坚果云兼容清理（按份数保留）</label>}
        {risk&&<p className="cross-platform-warning">{risk}关闭兼容清理后仅接受强 ETag。</p>}
        <label className="cross-platform-checkbox"><input type="checkbox" checked={config.autoPrune} onChange={e=>update('autoPrune',e.target.checked)}/>新上传校验成功后自动清理，每次最多 10 份</label>
      </details>}
      <div className="cross-platform-actions">
        <button type="button" onClick={saveConfig}><Save size={15}/> 保存配置</button>
        <button type="button" onClick={testConfig}><Cloud size={15}/> 测试连接</button>
        <button type="button" onClick={() => { if (window.confirm('仅清除本机保存的 WebDAV 地址、账号与密码。云文件和本机学习资料会保留。确定清除吗？')) void run('清除连接配置', async () => { await window.utaDesktop.webDav('clear'); window.dispatchEvent(new Event('uta:desktop-webdav-settings')); if (alive.current) { setConfig(emptyConfig); setSavedConfig(emptyConfig); validation.clear(); setFiles(null); setPreview(null); setMessage('已清除本机连接配置。') } }) }}>清除配置</button>
      </div>
    </fieldset>

    <section className="cross-platform-upload" aria-label="上传本机快照"><div><h4>上传本机资料</h4><p>包含歌词、封面、注音、学习进度、个人资料、对话及 AI 配置。主题、字体和窗口设置留在本机。</p></div><label className="cross-platform-checkbox"><input type="checkbox" checked={includeKey} disabled={disabled} onChange={event => setIncludeKey(event.target.checked)}/> 本次同时上传 AI API Key</label>{includeKey && <p className="cross-platform-warning">云快照未加密，上传前会再次确认密钥范围。通常两端分别配置密钥即可。</p>}<button className="cross-platform-primary" type="button" disabled={disabled || Boolean(recovery)} onClick={upload}><Upload size={16}/> 单独上传</button>{recovery && <small>请先完成上次恢复的数据核对，再上传，避免把未完整恢复的资料写入云端。</small>}</section>

    {autoUploadStatus?.phase === 'uploading' && <p role="status">正在自动上传新歌…</p>}
    {autoUploadStatus?.phase === 'complete' && <p role="status">已自动上传 {autoUploadStatus.count} 首新歌。</p>}
    {autoUploadStatus?.phase === 'failed' && <p role="status">自动上传失败，稍后重试。{autoUploadStatus.error}</p>}
    {mode==="legacy" && pendingUploads > 0 && <p role="status">{pendingUploads} 首新歌待自动上传。</p>}
    {busy && <div className="cross-platform-progress" role="status"><div><LoaderCircle className="spin" size={17}/><b>{status?.phase || busy}</b>{percentage !== null && <span>{percentage}%</span>}{!committing.current && <button type="button" onClick={cancel}><X size={14}/> 取消</button>}</div>{status?.title && <small>{status.title}</small>}{status?.total > 0 && <><progress max="100" value={percentage}/><small>{status.total === 100 && status.phase === '保存恢复前快照' ? `${percentage}%` : `${readableBytes(status.done)} / ${readableBytes(status.total)}`}</small></>}{committing.current && <small>{busy === '保存连接配置' ? '正在保存本机配置，请等待完成。' : '正在写入资料，请等待完成。'}</small>}</div>}
    {error && <p className="settings-message error" role="alert">{error}</p>}
    {message && <p className="settings-message success" role="status">{message}</p>}

    <section className="cross-platform-snapshots" aria-label="云端快照"><div className="cross-platform-section-heading"><div><h4>云端快照</h4><p>按来源查看备份。清理快照会保留全部独立附件。</p></div><button type="button" disabled={disabled} onClick={() => run('读取云端快照', options => readFiles(options, '云端快照列表已更新。'))}><RefreshCw size={15}/> 刷新列表</button></div>
      {usage&&<p>v3 {readableBytes(usage.v3)} · v4 {readableBytes(usage.v4)} · 目录 {readableBytes(usage.catalog)} · 封面 {readableBytes(usage.cover)} · 头像 {readableBytes(usage.avatar)} · 音频 {readableBytes(usage.audio)}</p>}
      {history && files.length>0 && <div className="sync-history">
        <b>{files.length} 份快照 · {readableBytes(history.total)}{files.some(f=>f.size<0)?'（部分大小未知）':''}</b>
        {history.devices.map((d,i)=><div key={i}>{d.label} · {d.count} 份 <small>最近 {d.latest?new Date(d.latest).toLocaleString():'时间未知'}</small></div>)}
        {history.quarantined.size>0 && <p className="cross-platform-warning">有 {history.quarantined.size} 份快照校验异常，已隔离并保留。</p>}
        {!history.safe ? <small>没有可核验的本机最新备份，或服务器未提供可核验的版本。已停用清理。</small> :
         targets.length ? <details><summary>可清理 {targets.length} 份 · {readableBytes(targetSize)}</summary>
          {targets.map(f=><p key={f.name}>{dateLabel(f.modified,f.name)} · {readableBytes(f.size)}</p>)}
          <button type="button" disabled={disabled||configDirty||!!recovery} onClick={clean}>确认清理本机历史快照</button>
         </details> : <small>暂无可清理的历史快照</small>}
      </div>}
      {files?.length>0 && !configDirty && <OtherSnapshots key={JSON.stringify(files)} files={files}
        config={savedConfig} disabled={disabled||!!recovery} onDelete={deleteOther}/>}
      {files === null ? <p className="cross-platform-empty">测试连接或刷新列表后，可查看另一端上传的快照。</p> : files.length === 0 ? <p className="cross-platform-empty">目录内还没有资料快照，可先在任一端上传。</p> : <ul>{files.map((file,i) => <li key={file.name+i}><div><b>{dateLabel(file.modified, file.name)}</b><small title={file.name}>{file.name.startsWith('UTA4-')?'v4':'v3'} · {deviceLabel(file.name,history.owner)} · {history.quarantined.has(file.name)?'校验异常 · ':''}{file.name}</small><small>{readableBytes(file.size)}</small></div>
        {history.verified.includes(file) && <button type="button" disabled={disabled||configDirty} onClick={()=>{
          try{setPinned(config,file,!history.pinned.has(file.name));setFiles(Object.assign([...files],{usage}))}catch(e){setError(e.message)}
        }}>{history.pinned.has(file.name)?'取消保留':'标记保留'}</button>}
        <button type="button" disabled={disabled} onClick={() => run('下载快照并预览', async options => { const inspection = await previewCrossPlatformSnapshot(config, file.name, options); await refreshPending(); if (alive.current) { await showPreview(inspection,options) } })}><Download size={15}/> 下载并预览</button></li>)}</ul>}</section>

    {preview && <section className="cross-platform-preview" aria-label="跨端快照预览">
      <div className="cross-platform-section-heading">
        <div><h4>快照预览</h4><small>{dateLabel(preview.extras.createdAt, preview.snapshotName)}</small></div>
        <button type="button" disabled={disabled} aria-label="关闭跨端快照预览" onClick={() => setPreview(null)}><X size={16}/></button>
      </div>
      <dl>
        <div><dt>快照歌曲</dt><dd>{previewSongs.length} 首</dd></div>
        <div><dt>可添加新歌</dt><dd>{newSongs.length} 首</dd></div>
        <div><dt>已匹配或待核对</dt><dd>{previewSongs.length - newSongs.length} 首</dd></div>
      </dl>
      {pendingNewSongs > 0 && <p>{pendingNewSongs} 首新歌包含云端音频，添加后可以按需下载。</p>}
      {newSongs.length === 0 && <p>这份快照里没有新歌。</p>}
      {summary.matched.map(m=><p key={m.id}>已匹配本机同曲 · {m.title}</p>)}
      {summary.conflicts.map(c=><p className="cross-platform-warning" key={c.id}>{c.title} · {c.reason}，保留本机资料</p>)}
      <details open={!!preview.syncKey}>
        <summary>查看歌曲清单</summary>
        <ul className="cross-platform-preview-songs">{previewSongs.map(song => <li key={song.id}>
          <span>{song.title}<small>{song.artist}</small></span>
          <small>{similar.includes(song.id)?'疑似重复':newSongIds.has(song.id) ? '可添加' : '已有 · 跳过'}</small>
        </li>)}</ul>
      </details>
      <div className="cross-platform-actions">
        <button className="cross-platform-primary" type="button" disabled={disabled || Boolean(recovery) || !newSongs.length} onClick={()=>addSongs()}>只添加新歌，保留本机记录</button>
        {preview.syncKey && <button type="button" disabled={disabled} onClick={()=>{if(window.confirm('跳过这份快照？仍可从历史备份查看。'))accept()}}>跳过本次</button>}
      </div>
      {!preview.syncKey && preview.extras.scope !== 'new-songs' && <details key={preview.snapshotName} className="cross-platform-full-restore">
        <summary>整份覆盖恢复</summary>
        <p className="cross-platform-warning">此操作会替换本机导入歌曲、学习记录、个人资料和对话。程序会先保存本机恢复点。</p>
        <fieldset disabled={disabled || Boolean(recovery)}>
          <legend>AI 配置如何处理</legend>
          <label><input type="radio" name="cross-ai-policy" checked={aiPolicy === 'keep'} onChange={() => setAiPolicy('keep')}/> 保留本机 AI 配置和密钥</label>
          <label><input type="radio" name="cross-ai-policy" checked={aiPolicy === 'snapshot'} onChange={() => setAiPolicy('snapshot')}/> 使用快照中的 AI 配置{!preview.extras.ai && '（此快照未提供配置，将保留本机配置）'}</label>
        </fieldset>
        {aiPolicy === 'snapshot' && preview.extras.ai && !preview.extras.ai.api_key && <p className="cross-platform-warning">快照未包含密钥：恢复此 AI 配置会清空本机 AI Key，之后需要重新填写。</p>}
        <div className="cross-platform-actions">
          <button type="button" disabled={disabled || Boolean(recovery)} onClick={restore}>确认恢复此快照</button>
        </div>
      </details>}
    </section>}

    <section className="cross-platform-pending" aria-label="待下载音频"><div className="cross-platform-section-heading"><div><h4>待下载音频</h4><p>这些歌曲的歌词已可学习，下载音频后即可播放。</p></div><button type="button" disabled={disabled} onClick={() => run('核对待下载歌曲', refreshPending)}><RefreshCw size={15}/> 刷新</button></div>{pending.length === 0 ? <p className="cross-platform-empty">当前没有待下载音频。</p> : <ul>{pending.map(song => <li key={song.id}><div><b>{song.title}</b><small>{song.artist} · {readableBytes(song.cloudAudio?.size)}</small></div><button type="button" disabled={disabled} onClick={() => run('下载歌曲音频', async options => { const record = await downloadPendingAudio(config, song.id, options); await onAudioReady?.(record); await refreshPending(); if (alive.current) setMessage(`《${record.title}》音频已下载并校验，歌词和学习记录已保留。`) })}><Download size={15}/> 下载音频</button></li>)}</ul>}</section>
  </section>
}
