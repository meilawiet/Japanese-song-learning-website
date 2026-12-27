import {compactEnabled} from './cloudCompact.js'
import {inspectCloudBackup} from './cloudBackup.js'
// 原 import {ownerId,receipts,remember,sourceId,pruneHistory} from './cloudHistory.js'
// 本机历史复核和清理共用同一套归属和版本规则。
// import {ownerId,receipts,remember,sourceId,pruneHistory,historyPlan,sameVersion,keepCount,strongTag,saveRechecked} from './cloudHistory.js'
// import {ownerId,receipts,remember,sourceId,pruneHistory,historyPlan,sameVersion,keepCount,strongTag,saveRechecked,compatible} from './cloudHistory.js'
import {externalCandidates,selectionKey,ownerId,receipts,remember,sourceId,pruneHistory,historyPlan,sameVersion,keepCount,strongTag,saveRechecked,compatible} from './cloudHistory.js'
import {setSyncRunning,synchronize,recordSync,readSyncState,fileKey} from './cloudSync.js'
// import {pruneRemote,webDavList,webDavDownload,webDavUpload,backupName,readWebDavSettings,validateWebDav} from './webDav.js'
// 扫描与实际导入使用相同的原生音频摘要能力。
import {digestCloudAudio} from './webDav.js'
import {pruneRemote,removeExternalSnapshot,webDavList,webDavDownload,webDavUpload,backupName,readWebDavSettings,validateWebDav} from './webDav.js'

// 只有服务端实际返回的字节与本机摘要一致、能完整解析时才授权未来清理。
async function verifySnapshot(config,name,receipt){
  const blob=await webDavDownload(config,name,undefined,{snapshot:true,sha256:receipt.sha256})
  if(blob.size!==receipt.size||!(await inspectCloudBackup(blob)).cloudCatalog)
    throw Error('云端快照不完整，历史备份已保留。')
  return blob.webDavTag||''
}

// 仅供「选择删除」二次确认调用。绝不写入本机回执，也不复用自动轮换的候选列表。
export async function deleteSelectedHistory(config,selected,{confirmed=false,owner,progress=()=>{}}={}){
  if(confirmed!==true||!selected.length||externalCandidates(selected,owner).length!==selected.length)
    throw Error('请选择要删除的旧版或其他设备备份，并确认删除。')
  // 同一次确认只覆盖一个明确来源，不能混入另一组文件。
  if(new Set(selected.map(f=>sourceId(f.name))).size!==1)throw Error('请按来源分别确认。')
  const targets=selected.map(f=>({...f}))
  const allowed=()=>{
    const saved=readWebDavSettings()
    const pending=readSyncState(config).pending
    const all=receipts(config,localStorage)
    const same=saved.url===config.url&&saved.username===config.username&&compatible(saved)===compatible(config)&&
      ownerId(localStorage)===owner
    return file=>same&&!all[file.name]&&
      (!pending||pending.key!==fileKey(file))
  }
  if(!targets.every(allowed()))throw Error('账号、回执或待核对状态已变化。')
  let files=await webDavList(config,false),count=0
  for(const file of targets){
    // 逐份删除后的目录同时作为下一项的核对依据，不接受未经确认的新条目。
    const current=new Set(externalCandidates(files,owner).map(selectionKey))
    const check=allowed()
    if(!targets.slice(count).every(f=>check(f)&&current.has(selectionKey(f))))
      throw Error('所选备份、账号或待核对状态已变化。')
    await removeExternalSnapshot(config,file,owner,()=>allowed()(file))
    files=await webDavList(config,false)
    if(files.some(f=>f.name===file.name))throw Error('目录尚未确认删除结果。')
    progress(++count,files)
  }
  return files
}

// 只读补验，每批最多五份。用户确认后重新读取目录，整批成功才一次性更新本机记录。
export async function recheckHistory(config,expected){
  const before=receipts(config,localStorage)
  const check=async()=>{
    const files=await webDavList(config,false)
    const plan=historyPlan(files,config,localStorage)
    const current=readWebDavSettings()
    if(!plan.recheck.length||current.url!==config.url||current.username!==config.username||
      JSON.stringify(plan.recheck)!==JSON.stringify(expected)||
      JSON.stringify(receipts(config,localStorage))!==JSON.stringify(before))
      throw Error('目录或本机记录已变化，请刷新后再复核。')
    return files
  }
  await check()
  const updates={}
  for(const file of expected){
    const receipt=before[file.name]
    const etag=await verifySnapshot(config,file.name,receipt)
    if(!strongTag(etag))throw Error('云盘回读仍未提供强版本号，已保留原记录。')
    if(!sameVersion(file.etag,etag))throw Error('回读版本与目录不一致，已保留原记录。')
    updates[file.name]={...receipt,etag}
  }
  const files=await check()
  saveRechecked(config,localStorage,before,updates)
  return {files,count:expected.length}
}

// 原 export async function cleanHistory(config,active,expected,requiredLatest){
//   return pruneHistory({config,storage:localStorage,active,expected,requiredLatest,
// 回读使用上传时实际保存的强版本。目录文本只用来核对。
// export async function cleanHistory(config,active,expected,requiredLatest,report){
// 每个候选开始前重新核实已保存设置，避免预览后换账号或撤销兼容授权。
export async function cleanHistory(config,active,expected,requiredLatest,report,progress){
  const authorized=()=>{
    const saved=readWebDavSettings()
    return active()&&saved.url===config.url&&saved.username===config.username&&
      compatible(saved)===compatible(config)&&keepCount(saved)===keepCount(config)
  }
//   return pruneHistory({config,storage:localStorage,active,expected,requiredLatest,report,
  return pruneHistory({config,storage:localStorage,active:authorized,progress,confirmRemoval:true,expected,requiredLatest,report,
    list:()=>webDavList(config,false),
    verify:async(file,receipt)=>{
      // if(await verifySnapshot(config,file.name,receipt)!==file.etag)throw Error('最新备份已变化，请重新同步。')
      if(await verifySnapshot(config,file.name,receipt)!==receipt.etag)throw Error('最新备份已变化，请重新同步。')
    },
    remove:(file,owner,receipt)=>pruneRemote(config,file,owner,receipt)})
}

// PUT 成功但响应丢失时，重试先读取同名快照。只承认上传开始时的修订号。
async function resumeVerification(config,active){
  const owner=ownerId(localStorage)
  const waiting=Object.entries(receipts(config,localStorage)).filter(([name,r])=>
    owner&&sourceId(name)===owner&&r?.verified===false)
  if(!waiting.length)return
  const files=await webDavList(config,false)
  for(const [name,r] of waiting){
    if(!active())return
    const file=files.find(f=>f.name===name)
    if(!file){remember(config,localStorage,name,null);continue}
    // 连续回读发现摘要不符的本机文件只隔离，不自动删除，不阻塞后续同步。
    let etag
    try{etag=await verifySnapshot(config,name,r)}
    catch(error){
      if(!error.snapshotMismatch||!active())throw error
      const state=readSyncState(config)
      recordSync(config,{initialized:true,seen:[...new Set([...state.seen,fileKey(file)])]},
        '上次上传的快照校验未通过，已保留原件并跳过')
      remember(config,localStorage,name,{quarantined:true})
      continue
    }
    if(!active())return
    const state=readSyncState(config)
    // 首次上传也可能丢失回应。初始化游标只承认这份回执，其他设备的新快照继续待核对。
    recordSync(config,{initialized:true,uploaded:name,uploadedKey:fileKey(file),revision:r.revision,
      fingerprint:r.fingerprint,includeKey:r.includeKey,seen:[...new Set([...state.seen,fileKey(file)])]},
      '上次上传已回读校验，未重复发送')
    remember(config,localStorage,name,{sha256:r.sha256,size:r.size,etag,verified:true})
  }
}

// 调用方持有原 WebDAV 互斥锁。立即同步和前台调度执行完全相同的方向判断。
// 新进程首次同步重新核对内容，避免把启动加载误标为人工修改。
let checkedLocal=false
// export async function syncClient(config,create,{automatic=false,active=()=>true,progress=()=>{},forceUpload=false}={}){
// 将查看变更和日常同步分开，复用同一份目录验证。
export async function syncClient(config,create,{automatic=false,active=()=>true,progress=()=>{},forceUpload=false,reviewOnly=false}={}){
//   const value=validateWebDav(config)
  // 同步调度、单独上传、去重和命名共享同一份格式选择，不把缺省值写回个人设置。
  const value=validateWebDav({...config,compact:compactEnabled(config)})
  const current=()=>{
    const saved=readWebDavSettings()
    return active()&&saved.url===value.url&&saved.username===value.username
  }
  if(!current())throw Error('请先保存 WebDAV 配置。')
  setSyncRunning(value,true)
  try{
    // 进度与传输量只显示给当前使用者，同步日志仅记结果。
    // 手动单独上传可以绕过损坏的远端文件，保留它和所有历史数据，供用户核对。
    // 断网恢复这一轮仍然保留原件，即使期间有新修改需要另传。
    const unresolved=Object.values(receipts(value,localStorage)).some(r=>r?.verified===false)
    if(!forceUpload)await resumeVerification(value,current)
    if(!current())return null
    let transfer,confirmed
    const result=await synchronize({
      config:value,automatic,forceUpload,reviewOnly,active:current,recheck:!checkedLocal,
      // 核对时仅读取已有目录。原 list:()=>webDavList(value,true),
      list:()=>webDavList(value,!reviewOnly),
      download:name=>webDavDownload(value,name,percent=>progress(percent,{phase:'download'})),
      inspect:inspectCloudBackup,
      // 只读计算候选音频的摘要，不下载或更改原文件。
      digestAudio:digestCloudAudio,
      create:()=>create(!!value.includeKey),
      // 旧上传 const name=backupName();transfer=await webDavUpload(value,backup,name,progress)
      upload:async (backup,checkpoint)=>{
        // const name=backupName(ownerId(localStorage,true))
        // 旧安卓只列出 UTA- 前缀，不能将精简格式误当作可直接覆盖的完整快照。
        const name=backupName(ownerId(localStorage,true)).replace(/^UTA-/,value.compact===true?'UTA4-':'UTA-')
        let receipt
        transfer=await webDavUpload(value,backup,name,progress,undefined,{
          async prepare(blob,{sha256}){
            if(!current()||!(await inspectCloudBackup(blob)).cloudCatalog)throw Error('快照验证失败或同步已暂停。')
            receipt={sha256,size:blob.size}
            remember(value,localStorage,name,{...receipt,...checkpoint,includeKey:!!value.includeKey,verified:false})
          },
          async confirm(){
            progress(99,{phase:'verify'})
            const etag=await verifySnapshot(value,name,receipt)
            // 先让同步游标落盘。如果此时退出，下次仍能依靠原回执继续校验。
            confirmed={...receipt,etag,verified:true}
          }
        })
        return name
      },
    })
    if(result&&!result.pending&&!reviewOnly)checkedLocal=true
    if(result?.uploaded&&confirmed)remember(value,localStorage,result.uploaded,confirmed)
    if(result&&transfer)result.transfer=transfer
    // 清理失败不重发已成功的上传。自动清理必须明确开启，并且刚上传的快照已经校验。
    // if(result?.uploaded&&!unresolved&&value.autoPrune===true&&readWebDavSettings().autoPrune===true&&current()&&!readSyncState(value).pending){
    //   try{
    //     const count=await cleanHistory(value,current,undefined,result.uploaded)
    //     if(count)result.message+='，'+recordSync(value,{},'已清理 '+count+' 份历史备份')
    //   }catch{result.message+='。'+recordSync(value,{},'清理已停止，请刷新查看历史备份')}
    // 每次操作前确认仍然授权。只把固定提示写入同步记录，清理失败不改变上传结果。
    if(result?.uploaded&&value.autoPrune===true&&current()&&readWebDavSettings().autoPrune===true){
      const allowed=()=>{
        const saved=readWebDavSettings()
        return current()&&saved.autoPrune===true&&keepCount(saved)===keepCount(value)&&!readSyncState(value).pending
      }
      let reason='',count=0
      if(unresolved)reason='本轮涉及未确认的上传，旧备份已保留'
      else if(!allowed())reason='设置已变化或有快照待核对'
      else try{
//         count=await cleanHistory(value,allowed,undefined,result.uploaded,note=>{reason=note})
        // 已完成的删除不因下一份失败而丢失计数，历史页同步刷新。
        count=await cleanHistory(value,allowed,undefined,result.uploaded,note=>{reason=note},
          (done,files)=>{count=done;result.files=files})
//       }catch{reason='目录、文件复核或条件删除失败，请刷新历史备份'}
      }catch{
        reason='目录复核、文件校验或删除失败，请刷新历史备份'
        if(current())try{result.files=await webDavList(value,false)}catch{/* 断网时保留最后一次目录 */}
      }
      if(current()){
//         const note=reason?'自动清理暂停，'+reason:count?'已清理 '+count+' 份历史备份':'按保留规则无需清理'
        const note=(count?'已清理 '+count+' 份历史备份':'')+
          (reason?(count?'，':'')+'自动清理暂停，'+reason:count?'':'按保留规则无需清理')
//         result.message+='。'+recordSync(value,{},note)
        result.message+='。'+recordSync(value,{lastPrune:{time:Date.now(),note}},note)
      }
    }
    return result
  }catch(error){
    // 仅保存通用提示，原生错误可能包含服务地址或用户信息。
    if(current())recordSync(value,{outcome:'failed'},'同步失败，本机资料保留，请检查连接后重试')
    throw error
  }finally{
    setSyncRunning(value,false)
  }
}
