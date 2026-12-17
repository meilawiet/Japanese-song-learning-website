import {inspectCloudBackup} from './cloudBackup.js'
import {ownerId,receipts,remember,sourceId,pruneHistory} from './cloudHistory.js'
import {setSyncRunning,synchronize,recordSync,readSyncState,fileKey} from './cloudSync.js'
import {pruneRemote,webDavList,webDavDownload,webDavUpload,backupName,readWebDavSettings,validateWebDav} from './webDav.js'

// 只有服务端实际返回的字节与本机摘要一致、能完整解析时才授权未来清理。
async function verifySnapshot(config,name,receipt){
  const blob=await webDavDownload(config,name,undefined,{snapshot:true,sha256:receipt.sha256})
  if(blob.size!==receipt.size||!(await inspectCloudBackup(blob)).cloudCatalog)
    throw Error('云端快照不完整，历史备份已保留。')
  return blob.webDavTag||''
}

export async function cleanHistory(config,active,expected,requiredLatest){
  return pruneHistory({config,storage:localStorage,active,expected,requiredLatest,
    list:()=>webDavList(config,false),
    verify:async(file,receipt)=>{
      if(await verifySnapshot(config,file.name,receipt)!==file.etag)throw Error('最新备份已变化，请重新同步。')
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
  const value=validateWebDav(config)
  const current=()=>{
    const saved=readWebDavSettings()
    return active()&&saved.url===value.url&&saved.username===value.username
  }
  if(!current())throw Error('请先保存 WebDAV 配置。')
  setSyncRunning(value,true)
  try{
    // 进度与传输量只显示给当前使用者，同步日志仅记结果。
    // 手动单独上传可以绕过损坏的远端文件，保留它和所有历史数据，供用户核对。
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
      create:()=>create(!!value.includeKey),
      // 旧上传 const name=backupName();transfer=await webDavUpload(value,backup,name,progress)
      upload:async (backup,checkpoint)=>{
        const name=backupName(ownerId(localStorage,true))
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
    if(result?.uploaded&&!unresolved&&value.autoPrune===true&&readWebDavSettings().autoPrune===true&&current()&&!readSyncState(value).pending){
      try{
        const count=await cleanHistory(value,current,undefined,result.uploaded)
        if(count)result.message+='，'+recordSync(value,{},'已清理 '+count+' 份历史备份')
      }catch{result.message+='。'+recordSync(value,{},'清理已停止，请刷新查看历史备份')}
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