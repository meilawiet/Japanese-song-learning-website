// 原 import {DIRTY_EVENT,REVISION} from './cloudSync.js'
import {queueCloudEdit} from './cloudSync.js'
import { registerPlugin } from '@capacitor/core'
import { DEFAULT_SYNC_SECONDS,syncSeconds } from './webDavSchedule.js'
import {createLearningBackup} from './learningBackup.js'
import {createCloudBackup} from './cloudBackup.js'
// 精简格式仅作用于 WebDAV，离线导出的完整备份不变。
// import {compactAsset,compactName,packCompact,expandCompact} from './cloudCompact.js'
import {compactEnabled,compactAsset,compactName,packCompact,expandCompact} from './cloudCompact.js'
// import {sameVersion} from './cloudHistory.js'
// import {sameVersion,bareMatch} from './cloudHistory.js'
// import {sameVersion,bareMatch,compatible} from './cloudHistory.js'
import {sameVersion,bareMatch,compatible,externalSnapshot} from './cloudHistory.js'
// 旧整曲附件：import {createCloudSongAsset,cloudSongDescriptor} from './cloudSongBackup.js'
import {createCloudAudioAsset,cloudSongDescriptor,validCloudAudio,CLOUD_CATALOG_VERSION} from './cloudSongBackup.js'
// 原凭据桥仅供 WebDAV，恢复点复用同一原生插件的独立槽。
const native=registerPlugin('UtaWebDav')
// 旧 const credentials=registerPlugin('UtaAiCredential') 会重复注册同一个插件。
import {credentialStore as credentials} from './aiSettings.js'
export {credentials}
const KEY='uta-webdav-v1'
// 原配置没有周期字段，统一按 24 小时补齐。
// export function readWebDavSettings() {try{return {url:'',username:'',auto:false,includeKey:false,...JSON.parse(localStorage.getItem(KEY)||'{}')}}catch{return {url:'',username:'',auto:false,includeKey:false}}}
export function readWebDavSettings() {try{return {url:'',username:'',auto:false,includeKey:false,syncSeconds:DEFAULT_SYNC_SECONDS,...JSON.parse(localStorage.getItem(KEY)||'{}')}}catch{return {url:'',username:'',auto:false,includeKey:false,syncSeconds:DEFAULT_SYNC_SECONDS}}}
export async function loadWebDavSettings() {const config=readWebDavSettings(),secret=await credentials.load({slot:'webdav'});return {...config,password:secret.value||''}}
export function validateWebDav(config) {let url;try{url=new URL(config.url)}catch{throw new Error('请填写有效的 WebDAV 目录地址。')}if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw new Error('请使用不含账号密码参数的 HTTPS 目录地址。');if(!config.username.trim()||!config.password)throw new Error('请填写账号和 WebDAV 应用密码。');return {...config,url:url.href.replace(/\/+$/,'')+'/'}}
// 配置保存后标记待上传，让用户首次开启自动同步时也能备份现有数据。
// export async function saveWebDavSettings(value) {const config=validateWebDav(value),{password,...safe}=config;await credentials.save({slot:'webdav',value:password});localStorage.setItem(KEY,JSON.stringify(safe));window.dispatchEvent(new Event('uta:webdav-settings'))}
// 保存周期后重新开始计时，凭据仍只存入 Android 加密空间。
// export async function saveWebDavSettings(value) {const config=validateWebDav(value),{password,...safe}=config;await credentials.save({slot:'webdav',value:password});localStorage.setItem(KEY,JSON.stringify(safe));markCloudDirty();window.dispatchEvent(new Event('uta:webdav-settings'))}
// export async function saveWebDavSettings(value) {const config=validateWebDav(value),{password,...safe}=config;safe.syncSeconds=syncSeconds(config);await credentials.save({slot:'webdav',value:password});localStorage.setItem(KEY,JSON.stringify(safe));localStorage.setItem('uta-webdav-last-check',String(Date.now()));markCloudDirty();window.dispatchEvent(new Event('uta:webdav-settings'))}
// 连接或密钥范围变化才需要重新比较内容；只切换时机不产生新的待上传任务。
export async function saveWebDavSettings(value){
  const previous=readWebDavSettings()
  const config=validateWebDav(value),{password,...safe}=config
  safe.syncSeconds=syncSeconds(config)
  await credentials.save({slot:'webdav',value:password})
  localStorage.setItem(KEY,JSON.stringify(safe))
  localStorage.setItem('uta-webdav-last-check',String(Date.now()))
  // if(previous.url!==safe.url||previous.username!==safe.username||!!previous.includeKey!==!!safe.includeKey)markCloudDirty()
  // 用户切换备份格式后，下一轮需要实际生成相应格式的快照。
  if(previous.url!==safe.url||previous.username!==safe.username||!!previous.includeKey!==!!safe.includeKey||
//     (previous.compact===true)!==(safe.compact===true))markCloudDirty()
    compactEnabled(previous)!==compactEnabled(safe))markCloudDirty()
  window.dispatchEvent(new Event('uta:webdav-settings'))
}
// 多个 propstat 中失败的占位属性不能覆盖成功值。重复且互相冲突的值按缺失处理。
function directoryFields(item){
  const elements=(node,tag)=>Array.from(node.getElementsByTagNameNS('*',tag))
  const blocks=elements(item,'propstat')
  const sources=blocks.length?blocks.filter(block=>{
    const status=elements(block,'status')[0]
    return !status||/^HTTP\/\S+\s+200(?:\s|$)/i.test(status.textContent.trim())
  }):[item]
  return tag=>{
    const values=new Set(sources.flatMap(source=>elements(source,tag).map(node=>node.textContent.trim())))
    return values.size===1?[...values][0]:''
  }
}
export function parseWebDavList(xml,base) {
  const doc=new DOMParser().parseFromString(xml,'application/xml');if(doc.querySelector('parsererror'))throw new Error('云目录返回内容无效。')
  // 代理错误页和空响应不能当成空目录触发上传。
  if(doc.documentElement.localName!=='multistatus'||!doc.getElementsByTagNameNS('*','response').length)throw Error('WebDAV 目录响应不完整。')
  const root=new URL(base.endsWith('/')?base:base+'/')
  // return [...doc.getElementsByTagNameNS('*','response')].flatMap(item=>{
  // 收集附件的容量和版本，但从不把附件放入快照队列或清理集合。
  const assets=new Map()
  const files=Array.from(doc.getElementsByTagNameNS('*','response')).flatMap(item=>{
    const href=item.getElementsByTagNameNS('*','href')[0]?.textContent;let url;try{url=new URL(href,root)}catch{return []}
    if(url.origin!==root.origin||!url.pathname.startsWith(root.pathname))return []
    // const name=decodeURIComponent(url.pathname.slice(root.pathname.length));if(!/^UTA-[A-Za-z0-9_.-]+\.uta-backup$/.test(name))return []
    const name=decodeURIComponent(url.pathname.slice(root.pathname.length))
    if(compactAsset.test(name)||/^_uta-audio-[a-f0-9]{64}\.bin$/.test(name)){
      const field=directoryFields(item),size=Number(field('getcontentlength'))
      assets.set(name,assets.has(name)?null:{size:Number.isSafeInteger(size)&&size>0?size:0,etag:field('getetag')})
      return []
    }
    if(!/^UTA4?-[A-Za-z0-9_.-]+\.uta-backup$/.test(name))return []
    // 旧返回仅有 name、size、modified；缺少强版本号的服务只允许备份与预览。
    // const etag=item.getElementsByTagNameNS('*','getetag')[0]?.textContent?.trim()||''
    // return [{name,etag,size:Number(item.getElementsByTagNameNS('*','getcontentlength')[0]?.textContent)||0,modified:item.getElementsByTagNameNS('*','getlastmodified')[0]?.textContent||''}]
    // 禁止把 WebDAV 集合当成单个快照。
    if(item.getElementsByTagNameNS('*','collection').length)return []
    const field=directoryFields(item)
    return [{name,etag:field('getetag'),size:Number(field('getcontentlength'))||0,modified:field('getlastmodified')}]
  }).sort((a,b)=>b.name.localeCompare(a.name))
  // 非枚举附加信息不写入同步游标，也不影响旧数组遍历和序列化。
  Object.defineProperty(files,'assets',{value:assets})
  return files
}
// 一次目录查询覆盖整个曲库，避免为每张封面单独查询。传输测试替身可只提供 stat。
async function assetIndex(config,transport){
  if(!transport.directory)return new Map()
  const {xml}=await transport.directory({config,list:true,create:false})
  return parseWebDavList(xml,config.url).assets
}
// 自动打开云端列表仅读取，不创建目录。原 export async function webDavList(config) {const value=validateWebDav(config),result=await native.directory({config:value,list:true,create:true});return parseWebDavList(result.xml,value.url)}
export async function webDavList(config,create=true) {const value=validateWebDav(config),result=await native.directory({config:value,list:true,create});return parseWebDavList(result.xml,value.url)}
// 旧进度把手机文件准备视为90%，实际 PUT 没有进度；保留旧流程供对照。
async function previousWebDavUpload(config,blob,name,progress=()=>{}) {
  if(blob.size>500*1024*1024)throw new Error('备份超过 500 MB，请减少歌曲后重试。')
  const value=validateWebDav(config),{id}=await native.begin()
  try {for(let offset=0;offset<blob.size;offset+=256*1024){const bytes=new Uint8Array(await blob.slice(offset,offset+256*1024).arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));await native.append({id,data:btoa(binary)});progress(Math.min(90,Math.round((offset+bytes.length)/blob.size*90)))}await native.upload({config:value,id,name});progress(100)}finally{await native.release({id}).catch(()=>{})}
}
// 准备、网络上传、等待服务器分别报告，百分比只在服务器成功后到100%。
// 传输适配器可注入，便于用原创字节验证复用/中断，不访问真实云盘。
async function stageBlob(blob,report,transport=native){
  if(!(blob instanceof Blob)||!blob.size||blob.size>500*1024*1024)throw new Error('文件大小无效或超过500 MB。')
  const {id}=await transport.begin()
  try{for(let offset=0;offset<blob.size;offset+=256*1024){const bytes=new Uint8Array(await blob.slice(offset,offset+256*1024).arrayBuffer());let binary='';for(let index=0;index<bytes.length;index+=8192)binary+=String.fromCharCode(...bytes.subarray(index,index+8192));await transport.append({id,data:btoa(binary)});report?.((offset+bytes.length)/blob.size,{phase:'prepare',sent:offset+bytes.length,total:blob.size})}return id}
  catch(error){await transport.release({id}).catch(()=>{});throw error}
}
async function uploadStaged(value,id,name,report,transport=native){
  const listener=await transport.addListener('transferProgress',event=>{if(event.id===id)report(event.phase==='server' ? .99 : event.sent/event.total*.98,event)})
  try{return await transport.upload({config:value,id,name})}finally{await listener.remove()}
}
// 音频摘要只覆盖原始音频；目录快照保存所有非音频资料。每次先校验，再提交快照。
export async function digestCloudAudio(blob,transport=native){
  const id=await stageBlob(blob,null,transport)
  try{return (await transport.digest({id})).sha256}finally{await transport.release({id}).catch(()=>{})}
}
// 旧上传只确认 PUT，S3 在提交目录前持久化摘要，上传后回读核验。
export async function webDavUpload(config,backup,name,progress=()=>{},transport=native,verification=null){
  const value=validateWebDav(config),started=Date.now()
  if(!backup||backup instanceof Blob||!Array.isArray(backup.songs)||backup.songs.length>1000)throw new Error('请从当前版本重新生成云备份。')
  // const core=createLearningBackup([],backup.state),descriptors=[]
  // 文件名前缀是传输格式标志。未明确开启时继续生成 v3。
  const compact=value.compact===true
  if(compact!==compactName(name))throw Error('备份文件名与所选格式不一致。')
  const core=compact?null:createLearningBackup([],backup.state),descriptors=[]
  let uploadedBytes=0,reusedSongs=0,uploadedSongs=0,networkMs=0,serverConfirmMs=0,attempts=0
  const account=result=>{networkMs+=result.elapsedMs||0;serverConfirmMs+=result.confirmMs||0;attempts+=result.attempts||1}
  for(const [index,record] of backup.songs.entries()){
    const report=(ratio,event)=>progress(Math.round((index+ratio)/(backup.songs.length+1)*99),{...event,title:record.title})
    let audio=null
    if(record.cloudPending){
      if(!validCloudAudio(record.cloudAudio))throw new Error('这首待下载歌曲来自旧备份，请重新导入歌曲后上传。')
      if(record.cloudAudio.origin&&record.cloudAudio.origin!==value.url)throw new Error('尚未下载的音频不能迁移到另一个云目录，请先下载音频。')
      audio=record.cloudAudio
      const info=await transport.stat({config:value,name:audio.name})
      if(!info.exists)throw new Error('云端音频已不存在，请从仍有音频的设备重新上传。')
      if(info.size>=0&&info.size!==audio.size)throw new Error('云端音频大小异常，未保存新备份。')
      reusedSongs++
    }else if(record.lyricsOnly!==true){
      const blob=createCloudAudioAsset(record),id=await stageBlob(blob,(ratio,event)=>report(ratio*.1,event),transport)
      try{
        const {sha256}=await transport.digest({id})
        audio={name:'_uta-audio-'+sha256+'.bin',size:blob.size,sha256,type:blob.type||''}
        if(!validCloudAudio(audio))throw new Error('音频摘要无效，未保存新备份。')
        report(.1,{phase:'check',sent:0,total:blob.size})
        const info=await transport.stat({config:value,name:audio.name})
        if(info.exists){if(info.size>=0&&info.size!==blob.size)throw new Error('已有云音频大小异常。');reusedSongs++}
        else{account(await uploadStaged(value,id,audio.name,(ratio,event)=>report(.1+ratio*.9,event),transport));uploadedBytes+=blob.size;uploadedSongs++}
      }finally{await transport.release({id}).catch(()=>{})}
    }else if(record.audioBlob!=null){throw new Error('纯歌词歌曲不应包含音频，请重新打开歌曲后上传。')}
    descriptors.push(cloudSongDescriptor(record,audio));report(1,{phase:'done'})
  }
  // 音频全部成功后才上传目录；失败不会生成引用缺失音频的新快照，也不会删除旧云文件。
  // const catalog=createCloudBackup(core,{...backup.extras,catalog:{version:CLOUD_CATALOG_VERSION,songs:descriptors}},backup.avatar)
  // 先上传缺失附件，所有操作仍用 If-None-Match:*。失败时旧快照和共享附件均不动。
  let catalog
  if(compact){
    const packed=await packCompact(backup,descriptors)
    const known=await assetIndex(value,transport)
    for(const [asset,bytes] of packed.assets){
      const existing=known.get(asset)
      // 完整目录中没有的附件直接条件创建，避免大曲库首次上传逐图额外发 PROPFIND。
      const info=existing?.size?{exists:true,size:existing.size}:
        transport.directory&&!known.has(asset)?{exists:false}:await transport.stat({config:value,name:asset})
      if(info.exists){
        if(info.size!==bytes.size)throw Error('已有云端附件大小异常，未提交精简备份。')
        continue
      }
      const part=await stageBlob(bytes,null,transport)
      try{
        account(await uploadStaged(value,part,asset,(_,event)=>progress(95,event),transport))
        uploadedBytes+=bytes.size
      }finally{await transport.release({id:part}).catch(()=>{})}
    }
    catalog=packed.file
  }else catalog=createCloudBackup(core,{...backup.extras,catalog:{version:CLOUD_CATALOG_VERSION,songs:descriptors}},backup.avatar)
  const id=await stageBlob(catalog,(ratio,event)=>progress(Math.round((backup.songs.length+ratio*.1)/(backup.songs.length+1)*99),event),transport)
  // 原 try{account(await uploadStaged(...))} 直接发送，保持传输统计和释放逻辑。
  try{
    if(verification)await verification.prepare(catalog,await transport.digest({id}))
    account(await uploadStaged(value,id,name,(ratio,event)=>progress(Math.round((backup.songs.length+.1+ratio*.9)/(backup.songs.length+1)*99),event),transport));uploadedBytes+=catalog.size}finally{await transport.release({id}).catch(()=>{})}
  if(verification)await verification.confirm()
  // reusedSongs/uploadedSongs沿用统计键，界面明确它们现在统计的是音频附件。
//   const result={uploadedBytes,reusedSongs,uploadedSongs,elapsedMs:Date.now()-started,networkMs,serverConfirmMs,attempts}
  const result={snapshotBytes:catalog.size,uploadedBytes,reusedSongs,uploadedSongs,elapsedMs:Date.now()-started,networkMs,serverConfirmMs,attempts}
  // 手动和自动上传均在服务端确认后记录，切换账号或目录不复用时间。
  localStorage.setItem('uta-webdav-last-success',JSON.stringify({url:value.url,username:value.username,time:Date.now()}))
  localStorage.setItem('uta-webdav-last-transfer',JSON.stringify(result));progress(100,{phase:'done',...result});return result
}

// 旧整曲附件上传实现保留对照，不再接收旧格式上传。
// export async function webDavUpload(config,backup,name,progress=()=>{}){
//   const value=validateWebDav(config),started=Date.now();let uploadedBytes=0,reusedSongs=0,uploadedSongs=0,networkMs=0,serverConfirmMs=0,attempts=0
//   const accountTransfer=result=>{networkMs+=result.elapsedMs||0;serverConfirmMs+=result.confirmMs||0;attempts+=result.attempts||1;return result}
//   // 保留原完整文件上传入口，兼容工具及旧备份测试；产品云端改用分离目录。
//   if(backup instanceof Blob){const id=await stageBlob(backup,(ratio,event)=>progress(Math.round(ratio*10),event));try{accountTransfer(await uploadStaged(value,id,name,(ratio,event)=>progress(Math.round(10+ratio*89),event)));uploadedBytes=backup.size}finally{await native.release({id}).catch(()=>{})}}
//   else{
//     const descriptors=[],records=backup.songs
//     if(!Array.isArray(records))throw new Error('云备份歌曲资料无效。')
//     for(const [index,record] of records.entries()){
//       const report=(ratio,event)=>progress(Math.round((index+ratio)/(records.length+1)*99),{...event,title:record.title})
//       let asset
//       if(record.cloudPending){
//         if(record.cloudAsset?.origin&&record.cloudAsset.origin!==value.url)throw new Error(`《${record.title}》尚未下载，不能迁移到另一个云目录。请先下载该歌曲。`)
//         asset=record.cloudAsset
//         const info=await native.stat({config:value,name:asset.name});if(!info.exists)throw new Error(`《${record.title}》的云歌曲文件已不存在，请从原设备重新上传。`)
//         if(info.size>=0&&info.size!==asset.size)throw new Error('云歌曲文件大小异常，未保存新备份。')
//         reusedSongs++
//       }else{
//         const blob=createCloudSongAsset(record),id=await stageBlob(blob,(ratio,event)=>report(ratio*.1,event))
//         try{
//           const {sha256}=await native.digest({id});asset={name:`_uta-song-${sha256}.uta-backup`,size:blob.size,sha256}
//           report(.1,{phase:'check',sent:0,total:blob.size})
//           const info=await native.stat({config:value,name:asset.name})
//           if(info.exists){if(info.size>=0&&info.size!==blob.size)throw new Error('已有云歌曲文件大小异常。');reusedSongs++}
//           else{accountTransfer(await uploadStaged(value,id,asset.name,(ratio,event)=>report(.1+ratio*.9,event)));uploadedBytes+=blob.size;uploadedSongs++}
//         }finally{await native.release({id}).catch(()=>{})}
//       }
//       // 目录不保存服务器账号密码，也不保存歌曲原歌词；只有音频附件包含完整歌曲。
//       descriptors.push(cloudSongDescriptor(record,{name:asset.name,size:asset.size,sha256:asset.sha256}));report(1,{phase:'done'})
//     }
//     const core=createLearningBackup([],backup.state),catalog=createCloudBackup(core,{...backup.extras,catalog:{version:1,songs:descriptors}},backup.avatar)
//     const id=await stageBlob(catalog,(ratio,event)=>progress(Math.round((records.length+ratio*.1)/(records.length+1)*99),event))
//     try{accountTransfer(await uploadStaged(value,id,name,(ratio,event)=>progress(Math.round((records.length+.1+ratio*.9)/(records.length+1)*99),event)));uploadedBytes+=catalog.size}finally{await native.release({id}).catch(()=>{})}
//   }
//   const result={uploadedBytes,reusedSongs,uploadedSongs,elapsedMs:Date.now()-started,networkMs,serverConfirmMs,attempts}
//   // 诊断只保存字节、时间和复用数量，不保存网址、账号、密钥或歌词。
//   localStorage.setItem('uta-webdav-last-transfer',JSON.stringify(result));progress(100,{phase:'done',...result});return result
// }
//
// 同一账号与目录只在内存保留少量已校验的附件。目录强版本变化、缺失或不确定时重新下载。
const assetCaches=new WeakMap()
async function hydrateCompact(file,config,transport){
  const index=await assetIndex(config,transport)
  const scope=JSON.stringify([config.url,config.username])
  let cache=assetCaches.get(transport)
  if(cache?.scope!==scope){
    cache={scope,items:new Map(),size:0}
    assetCaches.set(transport,cache)
  }
  file.expanded=await expandCompact(file,async(name,ref)=>{
    const entry=index.get(name),saved=cache.items.get(name)
    if(entry?.size===ref.size&&saved&&sameVersion(entry.etag,saved.webDavTag))return saved
    const bytes=await webDavDownload(config,name,undefined,{sha256:ref.sha256,expectedSize:ref.size},transport)
    if(entry?.size===ref.size&&sameVersion(entry.etag,bytes.webDavTag)){
      cache.size+=bytes.size-(saved?.size||0)
      cache.items.set(name,bytes)
      while(cache.size>24*1024*1024){
        const first=cache.items.keys().next().value
        cache.size-=cache.items.get(first).size
        cache.items.delete(first)
      }
    }
    return bytes
  })
}
export async function webDavDownload(config,name,progress=()=>{},options={},transport=native) {
  // 原 const {id,size}=await transport.download(...)，S3 增加 GET 的强版本信息。
  const value=validateWebDav(config),{id,size,etag}=await transport.download({config:value,name}),parts=[]
  // 旧流程只拼接数据，不核对每块长度，桥接偏移异常时仍显示下载完成。
  // try {for(let offset=0;offset<size;offset+=256*1024){const {data}=await transport.read({id,offset});parts.push(Uint8Array.from(atob(data),c=>c.charCodeAt(0)));progress(Math.round(Math.min(offset+256*1024,size)/size*100))}return new Blob(parts,{type:'application/octet-stream'})}finally{await transport.release({id}).catch(()=>{})}
  try {
    // 限制精简快照与附件在原生桥中进入 JS 的字节量。
    if((compactName(name)&&size>33*1024*1024)||(options.expectedSize&&options.expectedSize!==size))
      throw Error('精简备份或附件大小异常。')
    // 下载单曲前在原生文件上核对完整SHA-256，避免损坏或错误附件写入歌曲库。
    // 原来仅回读校验音频，快照校验失败同样拒绝继续。
    if(options.sha256&&(await transport.digest({id})).sha256!==options.sha256)throw Object.assign(
      // new Error(options.snapshot?'云备份校验失败，已保留历史备份。':'云歌曲校验失败，未保存，请重新上传该歌曲。'),
      new Error(options.snapshot?'云备份校验失败，已保留历史备份。':options.expectedSize?'精简备份附件校验失败，请检查云端原件。':'云歌曲校验失败，未保存，请重新上传该歌曲。'),
      {snapshotMismatch:!!options.snapshot})
    if(!Number.isSafeInteger(size)||size<=0||size>500*1024*1024)throw new Error('云备份文件大小无效。')
    for(let offset=0;offset<size;offset+=256*1024){
      const {data}=await transport.read({id,offset})
      const chunk=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
      // 最后一块按剩余大小校验，不允许缺失或重复多余字节进入备份解析。
      if(chunk.length!==Math.min(256*1024,size-offset))throw new Error('云备份下载不完整，请重试。')
      parts.push(chunk)
      progress(Math.round((offset+chunk.length)/size*100))
    }
    // const blob=new Blob(parts,{type:'application/octet-stream'});blob.webDavOrigin=value.url;blob.webDavTag=etag;return blob
    const blob=new Blob(parts,{type:'application/octet-stream'});blob.webDavOrigin=value.url;blob.webDavTag=etag
    if(compactName(name))await hydrateCompact(blob,value,transport)
    return blob
  }finally{await transport.release({id}).catch(()=>{})}
}
// 所有入口共用锁，避免自动备份与手动下载同时操作本机数据。
let running=false
// export async function withWebDavLock(task) {if(running)throw new Error('正在进行云端操作，请稍后。');running=true;try{return await task()}finally{running=false}}
// 手动同步完成后也要唤醒等待中的补传，先释放同一把锁再发通知。
export function webDavBusy(){return running}
export async function withWebDavLock(task){
  if(running)throw new Error('正在进行云端操作，请稍后。')
  running=true
  try{return await task()}
  finally{
    running=false
    if(typeof window!=='undefined')window.dispatchEvent(new Event('uta:webdav-idle'))
  }
}
// 原来只更新修订号。实时模式还需要通知调度器合并短时间内的多次操作。
// export function markCloudDirty(){
//   localStorage.setItem(REVISION,crypto.randomUUID())
//   window.dispatchEvent(new Event(DIRTY_EVENT))
// }
// 保存版本号及待上传标记后再通知调度器，离线也会保留。
export function markCloudDirty(){
  // 辅助标记写入失败时，保留已保存的本机学习结果，交由下次检查比对实际内容。
  try{queueCloudEdit(readWebDavSettings())}
  catch{window.dispatchEvent(new Event('uta:sync-queue-error'))}
}
// 原时间前缀后直接拼随机尾码。保留旧式调用，S3 追加匿名来源。
// 他端快照没有本机上传回执。只读主文件，不解包或下载引用的音频和图片。
// 首次 GET 取实际版本与摘要，独立的原生入口在 DELETE 前再次校验同一份文件。
export async function removeExternalSnapshot(config,file,owner,stillAllowed){
  const name=file.name
  if(!externalSnapshot(name,owner)||!stillAllowed())throw Error('所选备份或连接已变化。')
  const value=validateWebDav({...config,nutstorePrune:compatible(config)})
  const {id,etag,size}=await native.download({config:value,name})
  let sha256
  const bare=bareMatch(value,file,{etag})
  try{
    if(size!==file.size||(!bare&&!sameVersion(file.etag,etag)))throw Error('所选备份的大小或版本已变化。')
    // v1–v3 共用云备份文件头，v4 主文件为 GZIP。拒绝伪装的普通文件。
    const prefix=atob((await native.read({id,offset:0})).data)
    if(!(compactName(name)?prefix.startsWith('\x1f\x8b\x08'):prefix.startsWith('UTA-CLOUD-BACKUP\n')))
      throw Error('文件头与 UTA 备份格式不符。')
    sha256=(await native.digest({id})).sha256
  }finally{await native.release({id})}
  if(!stillAllowed())throw Error('连接或待核对状态已变化。')
  return native.deleteSelectedSnapshot({config:value,name,confirmedName:name,owner,etag,listed:file.etag,bare,sha256,size})
}

export function pruneRemote(config,file,owner,receipt){
  // 原 return native.pruneSnapshot({config:validateWebDav(config),name:file.name,owner,etag:file.etag,sha256:receipt.sha256})
  // 原生层必须使用回读获取的带引号版本做两次 If-Match，禁止直接使用目录裸值。
//   return native.pruneSnapshot({config:validateWebDav(config),name:file.name,owner,etag:receipt.etag,sha256:receipt.sha256})
  // 原生层只接收已按官方域名和用户偏好解析的布尔值，仍须回读同一裸版本。
//   return native.pruneSnapshot({config:validateWebDav(config),name:file.name,owner,etag:receipt.etag,
  return native.pruneSnapshot({config:validateWebDav({...config,nutstorePrune:compatible(config)}),name:file.name,owner,etag:receipt.etag,
    size:receipt.size,sha256:receipt.sha256,bare:bareMatch(config,file,receipt),listed:file.etag})
}
export function backupName(owner=''){return `UTA-${new Date().toISOString().replace(/[:.]/g,'-')}-${owner?owner+'-':''}${crypto.randomUUID().slice(0,8)}.uta-backup`}
