import {fileKey,readSyncState,syncMode,SYNC_EVENT} from '../lib/cloudSync.js'
import {historyPlan,keepCount,receipts,remember} from '../lib/cloudHistory.js'
import {syncClient,cleanHistory} from '../lib/cloudSyncClient.js'
import CloudPage from '../android-ui/CloudPage'
import { useEffect,useState } from 'react'
import { readWebDavSettings,loadWebDavSettings,saveWebDavSettings,webDavList,webDavDownload,webDavBusy,withWebDavLock } from '../lib/webDav'

// 云端保留新快照，下载先预览；密钥上传需要用户主动选择并确认警告。
export default function WebDavPanel({onCreateBackup,onRestore,onBack,ready=true,previewError,previewOpen}) {
  const [config,setConfig]=useState(()=>({...readWebDavSettings(),password:''}))
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(''),[progress,setProgress]=useState(0)
  const [files,setFiles]=useState([]),[message,setMessage]=useState(''),[error,setError]=useState(''),[transfer,setTransfer]=useState('')
  // 网络进度与手机文件准备分开显示，不再让90%代表还未开始的上传。
  // 原上传提示：await webDavUpload(config,blob,backupName(),setProgress);setMessage(`上传成功：${(blob.size/1048576).toFixed(1)} MB`)
  const reportTransfer=(value,event={})=>{setProgress(value);const phase={prepare:'准备手机文件',check:'检查云端已有音频',upload:'网络上传',server:'等待云端保存确认',verify:'回读校验',download:'下载快照',done:'完成'}[event.phase]||'传输';setTransfer(`${event.title?'《'+event.title+'》 · ':''}${phase}${event.total?' '+(event.sent/1048576).toFixed(1)+' / '+(event.total/1048576).toFixed(1)+' MB':''}${event.elapsedMs&&event.phase==='upload'?' · '+(event.sent/1024/(event.elapsedMs/1000)).toFixed(0)+' KB/s':''}`)}
  useEffect(()=>{let alive=true;loadWebDavSettings().then(value=>{if(alive)setConfig(value)}).catch(()=>{if(alive)setError('无法读取 WebDAV 密码。')}).finally(()=>{if(alive)setLoading(false)});return()=>{alive=false}},[])
  const update=(key,value)=>{setConfig(old=>({...old,[key]:value}));setError('');setMessage('')}
  async function task(label,work) {if(busy||loading)return;setShowPreviewError(['下载','同步','核对'].includes(label));setBusy(label);setError('');setMessage('');setProgress(0);setTransfer('');try{await withWebDavLock(work)}catch(failure){setError(failure.message||'云端操作失败。')}finally{setBusy('')}}
  function selectKey(value) {if(value&&!window.confirm('警告：API Key 可用于消费账户余额，不要轻易上传密钥。选择全部数据后，手动和自动备份均包含密钥，获取云备份的人可以读取它。确定包含 API Key 吗？'))return;update('includeKey',value)}
  // 原整页表单保留在设置入口；独立子页复用上传、下载、密钥确认和配置校验。
  const [editing,setEditing]=useState(false)
  const [connected,setConnected]=useState(false)
  const [saved,setSaved]=useState(null)
  // 预览错误仅跟随本次下载，其他操作后不再复用上次提示。
  const [showPreviewError,setShowPreviewError]=useState(false)
  // 同步状态随自动检查实时刷新，跨账号不复用记录。
  const [,redraw]=useState(0)
//   const [review,setReview]=useState(null)
  // 云端检查直接交给统一的本机预览，不再重复显示两次确认列表。
  const state=typeof window==='undefined'?{}:readSyncState(config)
  useEffect(()=>{
    const changed=()=>redraw(n=>n+1)
    window.addEventListener(SYNC_EVENT,changed)
    return ()=>window.removeEventListener(SYNC_EVENT,changed)
  },[])
//   const sync=(forceUpload=false)=>task('同步',async()=>{
//     setReview(null)
//     const result=await syncClient(config,onCreateBackup,{progress:reportTransfer,forceUpload})
  const sync=(forceUpload=false,reviewOnly=false)=>task(forceUpload?'上传':reviewOnly?'核对':'同步',async()=>{
    const result=await syncClient(config,onCreateBackup,{progress:reportTransfer,forceUpload,reviewOnly})
    if(!result)return
    setConnected(true);setFiles(result.files);setMessage(result.message)
//     if(result.preview)setReview(result)
    if(result.preview){
      setMessage('')
      await onRestore(result.preview.cloudFile,{key:result.pending.key,modified:result.pending.modified,remaining:result.pending.remaining,source:'sync',config:{url:config.url,username:config.username}})
    }
    if(result.uploaded){
//       const t=result.transfer
//       if(t)setMessage(result.message+'，传输 '+(t.uploadedBytes/1048576).toFixed(1)+' MB，复用 '+t.reusedSongs+' 段音频，耗时 '+(t.elapsedMs/1000).toFixed(1)+' 秒。')
      // 首页保留简短结果与清理警告，传输详情只在进行时展示。
      try{setFiles(await webDavList(config,false))}catch{setError('上传已成功，目录刷新失败，请手动刷新。')}
    }
  })
  const refresh=()=>task('读取云端',async()=>{
    setConnected(false);setFiles([])
    setFiles(await webDavList(config,false))
    setConnected(true)
  })
//   // 从个人页进入只读目录；不因重新渲染或修改草稿反复请求网络。
//   useEffect(()=>{
//     if(onBack&&!loading&&config.url&&config.username&&config.password)refresh()
//   },[loading])
  // 正在自动上传时打开页面，等传输释放锁后再读目录，不向用户误报“操作繁忙”。
  useEffect(()=>{
    if(!onBack||loading||!config.url||!config.username||!config.password)return
    if(!webDavBusy()){refresh();return}
    window.addEventListener('uta:webdav-idle',refresh,{once:true})
    return ()=>window.removeEventListener('uta:webdav-idle',refresh)
  },[loading])
  // 在页面停留期间若有自动上传，更新历史数量。上传期间产生新修改时让补传先执行。
  useEffect(()=>{
    if(!onBack||loading||busy||editing||previewOpen)return
    const onUpload=()=>{if(!webDavBusy())refresh()}
    window.addEventListener('uta:sync-uploaded',onUpload)
    return ()=>window.removeEventListener('uta:sync-uploaded',onUpload)
  },[loading,busy,editing,previewOpen,config])
  function closeEditor(){
    setConfig(saved);setEditing(false);setMessage('');setError('')
  }
  useEffect(()=>{
    if(!onBack||previewOpen||(!editing&&(!busy||busy==='读取云端')))return
    const back=e=>{e.preventDefault();if(!busy)closeEditor()}
    window.addEventListener('uta:navigate-back',back)
    return ()=>window.removeEventListener('uta:navigate-back',back)
  },[editing,busy,previewOpen])
  // 旧设置页上传绕过同步状态，两处现共用同一入口。
  // const upload=async()=>{await webDavList(config);const revision=localStorage.getItem('uta-cloud-revision-v1'),blob=await onCreateBackup(config.includeKey);const result=await webDavUpload(config,blob,backupName(),reportTransfer);if(config.url===readWebDavSettings().url)localStorage.setItem('uta-webdav-last-upload-revision',revision||'');setMessage(`上传成功：本次传输 ${(result.uploadedBytes/1048576).toFixed(1)} MB，复用 ${result.reusedSongs} 段音频，耗时 ${(result.elapsedMs/1000).toFixed(1)} 秒${config.includeKey?'，包含 API Key':'，不含 API Key'}。`);setFiles(await webDavList(config));setConnected(true)}
  // 两个入口共享设置字段，避免密钥提醒和自动同步周期规则不一致。
  // 历史备份列表按当前账号读取本机回执，摘要确认后才执行手动清理。
  const plan=onBack&&!editing&&connected&&typeof window!=='undefined'?historyPlan(files,config,localStorage):null
  const pin=file=>task('标记',async()=>{
    const receipt=receipts(config,localStorage)[file.name]
    if(!receipt?.verified||receipt.etag!==file.etag)throw Error('备份信息已变化，请刷新。')
    remember(config,localStorage,file.name,{...receipt,pinned:!receipt.pinned})
    setMessage(receipt.pinned?'已取消保留。':'本机清理将一直保留这份备份。')
  })
  const prune=()=>task('清理',async()=>{
    const expected=plan.remove.slice(0,10)
    if(!expected.length||state.pending)return
    const amount=expected.reduce((n,f)=>n+f.size,0)
    if(!window.confirm('从云端删除 '+expected.length+' 份本机历史快照，约 '+(amount/1048576).toFixed(1)+' MB？此操作无法撤销，歌曲音频和其他设备的备份会保留。'))return
    try{
      const count=await cleanHistory(config,()=>!readSyncState(config).pending,expected)
      setMessage('已清理 '+count+' 份历史备份。')
    }finally{
      setConnected(false);setFiles([])
      setFiles(await webDavList(config,false));setConnected(true)
    }
  })
//   const fields=<>
//     <p>歌曲、封面、歌词、学习进度、熟词本、歌单、最近学习、个人资料、对话与 AI 配置。</p>{[['url','服务器目录','url'],['username','账号','text'],['password','应用密码','password']].map(([key,label,type])=><label key={key}>{label}<input name={`webdav-${key}`} type={type} autoComplete="off" placeholder={key==='url'?'https://example.com/dav/UTA/':''} value={config[key]} disabled={Boolean(busy)||loading} onChange={event=>update(key,event.target.value)}/></label>)}
//     <fieldset disabled={Boolean(busy)||loading}><legend>上传范围</legend><label><input type="radio" name="cloud-keys" checked={!config.includeKey} onChange={()=>selectKey(false)}/>全部数据，不含 API Key（推荐）</label><label><input type="radio" name="cloud-keys" checked={config.includeKey} onChange={()=>selectKey(true)}/>全部数据，包含 API Key</label></fieldset>{config.includeKey&&<p role="alert">不要轻易上传 API Key。云备份中的密钥可以被读取并用于消费余额，请妥善保护云账号和文件。</p>}
//     {/* 原开关和秒数输入改为三种模式，保留旧 auto 与 syncSeconds 兼容。 */}
//     <label>同步模式
//       <select disabled={!!busy||loading} value={syncMode(config)} onChange={event=>{
//         const mode=event.target.value
//         update('mode',mode);update('auto',mode!=='manual')
//         if(mode==='scheduled'&&!Number(config.syncSeconds))update('syncSeconds',86400)
//       }}>
//         <option value="manual">手动</option><option value="realtime">实时</option><option value="scheduled">定时</option>
//       </select>
//     </label>
//     {syncMode(config)==='scheduled'&&<label>同步间隔（秒）
//       <input name="webdav-sync-seconds" inputMode="numeric" value={config.syncSeconds} disabled={!!busy||loading} onChange={event=>update('syncSeconds',event.target.value)}/>
//     </label>}
//     {config.auto&&<label className="webdav-auto"><input type="checkbox" disabled={!!busy||loading} checked={!!config.startup} onChange={event=>update('startup',event.target.checked)}/>启动时检查同步</label>}
//     <small>{syncMode(config)==='manual'?'仅在点击立即同步时检查。':syncMode(config)==='realtime'?'前台修改后约 30 秒同步，空闲时每 10 分钟检查。':'仅前台检查，重新打开后补做已到期检查。0 表示暂停。'} 检查时会读取云端目录和新快照。本机变更可自动上传，导入云端数据需确认。</small>
//   </>
//
  // 两个入口共用同一套字段。连接、调度和敏感数据分组，避免继承旧表单的底色。
  const disabled=!!busy||loading
  const mode=syncMode(config)
  function changeMode(next){
    update('mode',next)
    update('auto',next!=='manual')
    if(next==='scheduled'&&!Number(config.syncSeconds))update('syncSeconds',86400)
  }
//   // 两个快捷入口复用完整设置里的字段、校验和未保存退出逻辑。
//   const quick=editing==='mode'||editing==='scope'
//   const fields=<div className="dav-fields">
//     {!quick&&<section className="dav-card">
//       <h3>服务器连接</h3>
//       {[
//         ['url','服务器目录','url','https://example.com/dav/UTA/'],
//         ['username','账号','text','WebDAV 账号'],
//         ['password','应用密码','password','服务商提供的应用密码']
//       ].map(([key,label,type,hint])=><label className="dav-input" key={key}>
//         {label}<input name={'webdav-'+key} type={type} autoCapitalize="none" spellCheck={false} autoComplete="off"
//           placeholder={hint} value={config[key]} disabled={disabled} onChange={e=>update(key,e.target.value)}/>
//       </label>)}
//     </section>}
//     {(!quick||editing==='mode')&&<section className="dav-card">
//       {!quick&&<h3>同步方式</h3>}
//       <div role="group" aria-label="同步模式" className="dav-modes">
//         {[['manual','手动'],['realtime','实时'],['scheduled','定时']].map(([key,name])=>
//           <button type="button" key={key} disabled={disabled} aria-pressed={mode===key} onClick={()=>changeMode(key)}>{name}</button>)}
//       </div>
//       {mode==='scheduled'&&<label className="dav-input">同步间隔（秒）
//         <input name="webdav-sync-seconds" inputMode="numeric" value={config.syncSeconds} disabled={disabled} onChange={e=>update('syncSeconds',e.target.value)}/>
//       </label>}
//       {config.auto&&<label className="dav-check">启动时检查同步<input type="checkbox" disabled={disabled} checked={!!config.startup} onChange={e=>update('startup',e.target.checked)}/></label>}
//       <p>{mode==='manual'?'点击「立即同步」时检查云端变化。':mode==='realtime'?'在前台修改后约 30 秒同步，空闲时每 10 分钟检查。':'仅在前台定时检查，重新打开时补做已到期检查。填 0 暂停。'}{config.auto?'本机变更可自动上传，导入仍需确认。':''}</p>
//     </section>}
//     {!quick&&<section className="dav-card">
//       <h3>备份保留</h3>
//       <label className="dav-check">上传后自动清理<input type="checkbox" disabled={disabled} checked={config.autoPrune===true} onChange={e=>update('autoPrune',e.target.checked)}/></label>
//       <label className="dav-input">保留最近几份（1–100）
//         <input inputMode="numeric" value={config.keepRecent??5} disabled={disabled} onChange={e=>update('keepRecent',e.target.value)}/>
//       </label>
//       <p>另保留近 7 天每天一份、近 30 天每周一份。只清理本机已校验且未标记保留的快照，旧版、其他设备和音频不动。清理需回读文件，会产生下载流量。</p>
//     </section>}
//     {(!quick||editing==='scope')&&<section className="dav-card">
//       {!quick&&<h3>上传范围</h3>}
//       <p>歌曲、学习进度、熟词本、歌单、最近学习、个人资料、对话与 AI 配置。</p>
//       <label className="dav-check">包含 API Key<input type="checkbox" name="cloud-keys" checked={!!config.includeKey} disabled={disabled} onChange={e=>selectKey(e.target.checked)}/></label>
//       {config.includeKey?<p role="alert">云备份中的密钥可被读取并用于消费账户余额。</p>:<p>默认不上传密钥，建议保持关闭。</p>}
//     </section>}
//   </div>
  // 安卓的同步模式在首页直接保存，内嵌入口继续提供完整模式表单。
  const fields=<div className="dav-fields">
    <section className="dav-card">
      <h3>服务器连接</h3>
      {[
        ['url','服务器目录','url','https://example.com/dav/UTA/'],
        ['username','账号','text','WebDAV 账号'],
        ['password','应用密码','password','服务商提供的应用密码']
      ].map(([key,label,type,hint])=><label className="dav-input" key={key}>
        {label}<input name={'webdav-'+key} type={type} autoCapitalize="none" spellCheck={false} autoComplete="off"
          placeholder={hint} value={config[key]} disabled={disabled} onChange={e=>update(key,e.target.value)}/>
      </label>)}
    </section>
    {!onBack&&<section className="dav-card">
      <h3>同步方式</h3>
      <div role="group" aria-label="同步模式" className="dav-modes">
        {[['manual','手动'],['realtime','实时'],['scheduled','定时']].map(([key,name])=>
          <button type="button" key={key} disabled={disabled} aria-pressed={mode===key} onClick={()=>changeMode(key)}>{name}</button>)}
      </div>
      {mode==='scheduled'&&<label className="dav-input">同步间隔（秒）
        <input name="webdav-sync-seconds" inputMode="numeric" value={config.syncSeconds} disabled={disabled} onChange={e=>update('syncSeconds',e.target.value)}/>
      </label>}
      {config.auto&&<label className="dav-check">启动时检查同步<input type="checkbox" disabled={disabled} checked={!!config.startup} onChange={e=>update('startup',e.target.checked)}/></label>}
      {/* 原说明：实时模式在前台修改后约 30 秒 / 5 秒同步。 */}
      <p>{mode==='manual'?'点击「立即同步」时检查云端变化。':mode==='realtime'?'在前台最后一次修改约 15 秒后同步，上传期间的新修改会排队补传，空闲时每 10 分钟检查。':'仅在前台定时检查，重新打开时补做已到期检查。填 0 暂停。'}{config.auto?'本机变更可自动上传，导入仍需确认。':''}</p>
    </section>}
    <section className="dav-card">
      <h3>备份保留</h3>
      <label className="dav-check">上传后自动清理<input type="checkbox" disabled={disabled} checked={config.autoPrune===true} onChange={e=>{if(!e.target.checked||window.confirm('上传成功后将自动清理符合条件的本机旧备份，确定开启吗？'))update('autoPrune',e.target.checked)}}/></label>
      <label className="dav-input">保留最近几份（1–100）
        <input inputMode="numeric" value={config.keepRecent??5} disabled={disabled} onChange={e=>update('keepRecent',e.target.value)}/>
      </label>
      <p>另保留近 7 天每天一份、近 30 天每周一份。只清理本机已校验且未标记保留的快照，旧版、其他设备和音频不动。清理需回读文件，会产生下载流量。</p>
    </section>
    <section className="dav-card">
      <h3>上传范围</h3>
      <p>歌曲、学习进度、熟词本、歌单、最近学习、个人资料、对话与 AI 配置。</p>
      <label className="dav-check">包含 API Key<input type="checkbox" name="cloud-keys" checked={!!config.includeKey} disabled={disabled} onChange={e=>selectKey(e.target.checked)}/></label>
      {config.includeKey?<p role="alert">云备份中的密钥可被读取并用于消费账户余额。</p>:<p>默认不上传密钥，建议保持关闭。</p>}
    </section>
  </div>
  if(onBack){
    // 原入口     const edit=()=>{setReview(null);setSaved(config);setEditing(true);setError('');setMessage('')}
//     // 齿轮保留完整表单，快捷页不显示服务器凭据和保留策略。
//     const edit=section=>{
//       setReview(null);setSaved(config)
//       setEditing(section==='mode'||section==='scope'?section:true)
//       setError('');setMessage('')
//     }
    // 首页切换即保存，不更换连接，不清空已加载的历史列表。
    const edit=()=>{setSaved(config);setEditing(true);setError('');setMessage('')}
    const setSchedule=patch=>task('保存',async()=>{
      const next={...config,...patch}
      if(!config.auto&&next.auto&&next.includeKey&&!window.confirm('自动上传将包含 API Key，确定开启自动同步吗？'))return
      await saveWebDavSettings(next)
      setConfig({...readWebDavSettings(),password:config.password})
    })
    const save=()=>task('保存',async()=>{
      if(String(config.keepRecent??5)!==String(keepCount(config)))throw Error('最近保留数量请填 1 到 100 的整数。')
      const old=readWebDavSettings()
      // 换账号或目录后，在新连接中重新开启清理。
      if(config.autoPrune&&(config.username!==old.username||config.url!==old.url)&&old.url){
        setConfig(prev=>({...prev,autoPrune:false}));throw Error('连接已变更，已关闭自动清理，请再次保存。')
      }
      if(config.includeKey&&config.url!==old.url&&!window.confirm('新服务器会收到包含 API Key 的备份，确定继续吗？'))return
      await saveWebDavSettings(config)
      setConfig({...readWebDavSettings(),password:config.password})
//       // 快捷页没有修改连接，保留云端列表，保存后无需再做网络测试。
//       if(quick){
//         setEditing(false)
//         setMessage(editing==='mode'?'同步模式已保存':'上传范围已保存')
//         return
//       }

      setEditing(false);setFiles([]);setConnected(false)
      setMessage('配置已保存')
      setFiles(await webDavList(config,false));setConnected(true)
    })
//     return <CloudPage {...{plan,pin,prune,config,files,connected,loading,busy,progress,transfer,message,editing,ready,refresh,edit}}
//       error={error||(!editing&&showPreviewError&&previewError)} back={editing?closeEditor:onBack}
//       sync={()=>sync()} state={state} review={review?.pending?.key===state.pending?.key?review:null}
//       skip={()=>task('跳过',async()=>{if(window.confirm('只跳过本次快照，不修改本机。仍可从历史备份手动导入。')){
//         if(!acceptSnapshot(config,review.pending.key))throw Error('待处理快照已变化，请重新同步。')
//         setReview(null);setMessage('已跳过本次快照。')
//       }})}
//       preview={()=>task('下载',async()=>{
//         // 只提醒异号疑似重复，后续身份合并阶段再处理选择性导入。
//         // 允许先看详情，添加时才需要确认。
//         const context={key:review.pending.key,similar:review.pending.similar,config:{url:config.url,username:config.username}}
//         await onRestore(review.preview.cloudFile,context)
//       })}
//       upload={()=>sync(true)}
//       download={file=>task('下载',async()=>{
//         // 从历史列表处理当前待核对快照时同样推进游标，其他旧快照不影响它。
//         const context=state.pending?.key===fileKey(file)?{key:state.pending.key,similar:state.pending.similar,config:{url:config.url,username:config.username}}:null
//         await onRestore(await webDavDownload(config,file.name,setProgress),context)
//       })}
//       toggle={()=>task('保存',async()=>{
//         if(!config.auto&&config.mode!=='realtime'&&Number(config.syncSeconds)===0){edit();setMessage('请先设置大于 0 的检查间隔，再开启自动备份。');return}
//         const next={...config,auto:!config.auto}
//         await saveWebDavSettings(next);setConfig(next)
//       })}>
//       {/* 旧的表单按钮区供对照。
//       {editing&&<div className="webdav-panel">
//         {fields}
//         <div className="webdav-actions">
//           <button disabled={loading||!!busy} onClick={save}>保存配置</button>
//           <button disabled={loading||!!busy} onClick={()=>task('连接',async()=>{await webDavList(config);setMessage('连接成功')})}>测试连接</button>
//         </div>
//       </div>}
//       */}
//       {editing&&<>
//         {fields}
//         <div className="dav-actions">
//           {/* 只有完整设置提供测试连接，快捷页可直接放弃本次修改。 */}
//           {quick
//             ? <button type="button" disabled={disabled} onClick={closeEditor}>取消</button>
//             : <button type="button" disabled={disabled} onClick={()=>task('连接',async()=>{await webDavList(config);setMessage('连接成功')})}>测试连接</button>
//           }
//           {/* 原保存按钮统一显示「保存配置」，快捷页简写为「保存」。 */}
//           <button type="button" className="dav-primary" disabled={disabled} onClick={save}>{quick?'保存':'保存配置'}</button>
//         </div>
//       </>}
//     </CloudPage>
    // 查看变更仅执行检查；历史预览只在命中当前待处理项时推进游标。
    return <CloudPage {...{plan,pin,prune,config,files,connected,loading,busy,progress,transfer,message,editing,ready,refresh,edit,previewOpen,setSchedule,state}}
      error={error||(!editing&&showPreviewError&&previewError)} back={editing?closeEditor:onBack}
      sync={()=>sync(false,!!state.pending)} upload={()=>sync(true)}
      download={file=>task('下载',async()=>{
        const context=state.pending?.key===fileKey(file)?{key:state.pending.key,source:'history',config:{url:config.url,username:config.username}}:null
        await onRestore(await webDavDownload(config,file.name,setProgress),context)
      })}>
      {editing&&<>
        {fields}
        <div className="dav-actions">
          <button type="button" disabled={disabled} onClick={()=>task('连接',async()=>{await webDavList(config);setMessage('连接成功')})}>测试连接</button>
          <button type="button" className="dav-primary" disabled={disabled} onClick={save}>保存配置</button>
        </div>
      </>}
    </CloudPage>
  }
  // 原内联上传过程提取为 upload。
  // 原提示“合并记录与整份覆盖均需单独确认”，现保留整份恢复确认。
  return <section className="webdav-panel"><h3>WebDAV 云同步</h3>{fields}<div className="webdav-actions"><button type="button" disabled={Boolean(busy)||loading} onClick={()=>task('保存',async()=>{const old=readWebDavSettings();if(config.includeKey&&config.url!==old.url&&!window.confirm('新服务器会收到包含 API Key 的备份，确定继续吗？'))return;await saveWebDavSettings(config);setMessage('WebDAV 配置已保存。')})}>保存配置</button><button type="button" disabled={Boolean(busy)||loading} onClick={()=>task('连接',async()=>{setFiles(await webDavList(config));setMessage('连接成功，已读取云目录。')})}>测试连接</button><button type="button" disabled={Boolean(busy)||loading} onClick={()=>sync(true)}>上传本机数据</button><button type="button" disabled={Boolean(busy)||loading} onClick={()=>task('读取云端',async()=>{setFiles(await webDavList(config));setMessage('云端列表已更新。')})}>查看云端备份</button></div>{busy&&<p role="status">正在{busy}…{progress>0?` ${progress}%`:''}{transfer&&<small>{transfer}</small>}</p>}{error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}<div className="webdav-files">{files.map(file=><article key={file.name}><div><strong>{file.modified?new Date(file.modified).toLocaleString('zh-CN'):file.name}</strong><small>{(file.size/1048576).toFixed(1)} MB</small></div><button type="button" disabled={Boolean(busy)||loading} onClick={()=>task('下载',async()=>{await onRestore(await webDavDownload(config,file.name,setProgress))})}>下载并预览</button></article>)}</div><small>新备份直接恢复歌词、时间戳、封面和学习记录，音频在歌曲库按首下载；只有音频文件内容变化时才上传新音频，云端缺失时补传。旧格式备份不再支持，请重新上传。只添加新歌，保留本机记录。整份覆盖需单独确认。云盘可能按容量和流量计费。</small></section>
}

// 音频拆分前的代码行保留对照（不执行）。
//   const reportTransfer=(value,event={})=>{setProgress(value);const phase={prepare:'准备手机文件',check:'检查云端已有歌曲',upload:'网络上传',server:'等待云端保存确认',done:'完成'}[event.phase]||'传输';setTransfer(`${event.title?'《'+event.title+'》 · ':''}${phase}${event.total?' '+(event.sent/1048576).toFixed(1)+' / '+(event.total/1048576).toFixed(1)+' MB':''}${event.elapsedMs&&event.phase==='upload'?' · '+(event.sent/1024/(event.elapsedMs/1000)).toFixed(0)+' KB/s':''}`)}
//   return <section className="webdav-panel"><h3>WebDAV 云备份</h3><p>歌曲、封面、歌词、学习进度、个人资料、对话与 AI 配置。</p>{[['url','服务器目录','url'],['username','账号','text'],['password','应用密码','password']].map(([key,label,type])=><label key={key}>{label}<input name={`webdav-${key}`} type={type} autoComplete="off" placeholder={key==='url'?'https://example.com/dav/UTA/':''} value={config[key]} disabled={Boolean(busy)||loading} onChange={event=>update(key,event.target.value)}/></label>)}<fieldset disabled={Boolean(busy)||loading}><legend>上传范围</legend><label><input type="radio" name="cloud-keys" checked={!config.includeKey} onChange={()=>selectKey(false)}/>全部数据，不含 API Key（推荐）</label><label><input type="radio" name="cloud-keys" checked={config.includeKey} onChange={()=>selectKey(true)}/>全部数据，包含 API Key</label></fieldset>{config.includeKey&&<p role="alert">不要轻易上传 API Key。云备份中的密钥可以被读取并用于消费余额，请妥善保护云账号和文件。</p>}<label className="webdav-auto"><input type="checkbox" name="webdav-auto" checked={config.auto} disabled={Boolean(busy)||loading} onChange={event=>update('auto',event.target.checked)}/>开启自动同步</label>{/* 原来的固定每分钟检查说明：<small>默认关闭。应用打开期间每分钟检查本机变更并自动上传新备份，应用关闭后暂停。云端下载恢复需确认，避免覆盖本机记录。</small> */}<label>自动同步间隔（秒）<input name="webdav-sync-seconds" type="text" inputMode="numeric" pattern="[0-9]+" value={config.syncSeconds} disabled={Boolean(busy)||loading} onChange={event=>update('syncSeconds',event.target.value)}/></label><small>默认间隔 86400 秒（24 小时），仅支持 0 或正整数。60 表示每分钟检查，0 表示停止定时检查。自动同步默认关闭，应用关闭期间暂停，重新打开后补做已到期检查。云端恢复需确认。</small><div className="webdav-actions"><button type="button" disabled={Boolean(busy)||loading} onClick={()=>task('保存',async()=>{const old=readWebDavSettings();if(config.includeKey&&config.url!==old.url&&!window.confirm('新服务器会收到包含 API Key 的备份，确定继续吗？'))return;await saveWebDavSettings(config);setMessage('WebDAV 配置已保存。')})}>保存配置</button><button type="button" disabled={Boolean(busy)||loading} onClick={()=>task('连接',async()=>{setFiles(await webDavList(config));setMessage('连接成功，已读取云目录。')})}>测试连接</button><button type="button" disabled={Boolean(busy)||loading} onClick={()=>task('上传',async()=>{await webDavList(config);const revision=localStorage.getItem('uta-cloud-revision-v1'),blob=await onCreateBackup(config.includeKey);const result=await webDavUpload(config,blob,backupName(),reportTransfer);if(config.url===readWebDavSettings().url)localStorage.setItem('uta-webdav-last-upload-revision',revision||'');setMessage(`上传成功：本次传输 ${(result.uploadedBytes/1048576).toFixed(1)} MB，复用 ${result.reusedSongs} 首歌曲，耗时 ${(result.elapsedMs/1000).toFixed(1)} 秒${config.includeKey?'，包含 API Key':'，不含 API Key'}。`);setFiles(await webDavList(config))})}>上传本机数据</button><button type="button" disabled={Boolean(busy)||loading} onClick={()=>task('读取云端',async()=>{setFiles(await webDavList(config));setMessage('云端列表已更新。')})}>查看云端备份</button></div>{busy&&<p role="status">正在{busy}…{progress>0?` ${progress}%`:''}{transfer&&<small>{transfer}</small>}</p>}{error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}<div className="webdav-files">{files.map(file=><article key={file.name}><div><strong>{file.modified?new Date(file.modified).toLocaleString('zh-CN'):file.name}</strong><small>{(file.size/1048576).toFixed(1)} MB</small></div><button type="button" disabled={Boolean(busy)||loading} onClick={()=>task('下载',async()=>{await onRestore(await webDavDownload(config,file.name,setProgress))})}>下载并预览</button></article>)}</div><small>新备份先恢复歌曲目录、封面和学习记录，音频与歌词在歌曲库按首下载；相同歌曲附件复用。旧完整备份仍会下载全部音频。恢复会替换当前数据，云盘可能按容量和流量计费。</small></section>

// 中文说明：默认云端导歌保留手机记录。原底部提示保留：恢复会替换当前数据，云盘可能按容量和流量计费。
