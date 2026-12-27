import {createLearningBackup} from './learningBackup.js'
import {createCloudBackup} from './cloudBackup.js'

// S4 外层只保存经常变化的学习资料。附件按实际字节命名，禁止从云端接受任意路径。
const MB=1024*1024
const limits={catalog:17*MB,cover:375000,avatar:10*MB}
const jpeg='data:image/jpeg;base64,'
const object=value=>value&&typeof value==='object'&&!Array.isArray(value)
export const compactAsset=/^_uta-(catalog|cover|avatar)-[a-f0-9]{64}\.bin$/
export const compactAvailable=()=>typeof CompressionStream==='function'&&typeof DecompressionStream==='function'&&!!globalThis.crypto?.subtle
// 旧设置没有 compact 字段时按设备能力决定。显式关闭和无压缩能力时写兼容格式。
export const compactEnabled=config=>compactAvailable()&&(config.compact===undefined||config.compact===true)
export const compactName=name=>typeof name==='string'&&name.startsWith('UTA4-')
const invalid=()=>{throw Error('精简备份或附件损坏，请保留原文件并检查云端目录。')}

// 逐块限制解压长度，防止小文件展开时耗尽手机内存。解码器必须读到文件结束以校验 GZIP 尾部。
async function gzip(data,limit){
  if(!compactAvailable())throw Error('当前系统不支持精简备份，请更新 Android 系统 WebView。')
  const input=new Blob([JSON.stringify(data)])
  if(input.size>limit)throw Error('备份资料过大，无法生成精简备份。')
  return new Response(input.stream().pipeThrough(new CompressionStream('gzip'))).blob()
}
async function unpack(blob,limit){
  if(!compactAvailable())throw Error('请更新 Android 系统 WebView 后读取精简备份。')
  if(!blob.size||blob.size>limit+MB)invalid()
  const reader=blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  let length=0
  const chunks=[]
  try{
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      length+=value.byteLength
      if(length>limit){await reader.cancel();invalid()}
      chunks.push(value)
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await new Blob(chunks).arrayBuffer()))
  }catch{invalid()}
}
async function digest(blob){
  const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
function assetName(kind,ref){
  if(!object(ref)||typeof ref.sha256!=='string'||!/^[a-f0-9]{64}$/.test(ref.sha256)||
    !Number.isSafeInteger(ref.size)||ref.size<1||ref.size>limits[kind])invalid()
  return '_uta-'+kind+'-'+ref.sha256+'.bin'
}

// 封面和覆盖封面共用字节。普通网址保持原样，不额外访问图片网站。
async function mapArtwork(value,convert){
  const copy={...value}
  if(copy.artworkUrl!=null)copy.artworkUrl=await convert(copy.artworkUrl)
  return copy
}
async function mapOverrides(state,convert){
  // 错误类型不能静默转换成空封面表。
  if(state.artworkOverrides!=null&&!object(state.artworkOverrides))invalid()
  const entries=[]
  for(const [key,value] of Object.entries(state.artworkOverrides||{})){
    if(!object(value))invalid()
    entries.push([key,await mapArtwork(value,convert)])
  }
  return {...state,artworkOverrides:Object.fromEntries(entries)}
}
export async function packCompact(backup,descriptors){
  if(!compactAvailable())throw Error('当前系统不支持精简备份，请更新 Android 系统 WebView。')
  const assets=new Map()
  async function add(kind,blob){
    const ref={sha256:await digest(blob),size:blob.size}
    assets.set(assetName(kind,ref),blob)
    return ref
  }
  const cover=async url=>{
    if(typeof url!=='string'||!url.startsWith(jpeg))return url
    if(url.length>500000)invalid()
    const bytes=Uint8Array.from(atob(url.slice(jpeg.length)),c=>c.charCodeAt(0))
    return add('cover',new Blob([bytes]))
  }
  const songs=[]
  for(const song of descriptors)songs.push(await mapArtwork(song,cover))
  const catalog=await add('catalog',await gzip({version:2,songs},16*MB))
  const avatar=backup.avatar?{...await add('avatar',backup.avatar),type:backup.avatar.type}:null
  const state=await mapOverrides(backup.state,cover)
  const file=await gzip({version:4,createdAt:new Date().toISOString(),catalog,avatar,state,extras:backup.extras},32*MB)
  // 上传前走一次与下载相同的解码与旧协议校验，确保每份已发布快照可被本机读取。
  file.expanded=await expandCompact(file,name=>assets.get(name))
  return {file,assets}
}

// 先校验引用、总量和实际摘要，再交给 v3 的完整校验和恢复流程。任何缺件都不能被当成空资料。
export async function expandCompact(file,load){
  const root=await unpack(file,32*MB)
  // 拒绝伪造的内嵌目录、头像尺寸和核心长度。实际长度只由已核对的附件及核心生成。
  if(root?.version!==4||!object(root.state)||!object(root.extras)||typeof root.createdAt!=='string'||
    !Number.isFinite(Date.parse(root.createdAt))||!object(root.state.progress)||!object(root.state.annotations)||
    !object(root.state.aiReviews)||!object(root.state.sentenceExplanations)||
    ['catalog','avatarSize','avatarType','coreSize','createdAt','version'].some(k=>Object.hasOwn(root.extras,k)))invalid()
  if(root.avatar!==null&&!['image/jpeg','image/png','image/webp','image/gif'].includes(root.avatar?.type))invalid()
  const cached=new Map()
  let coverBytes=0
  async function get(kind,ref){
    const name=assetName(kind,ref)
    if(kind==='cover'){
      coverBytes+=ref.size
      if(coverBytes>24*MB)invalid()
    }
    if(!cached.has(name)){
      const blob=await load(name,ref)
      if(!(blob instanceof Blob)||blob.size!==ref.size||await digest(blob)!==ref.sha256)invalid()
      cached.set(name,blob)
    }
    const blob=cached.get(name)
    if(blob.size!==ref.size)invalid()
    return blob
  }
  const catalog=await unpack(await get('catalog',root.catalog),16*MB)
  if(catalog?.version!==2||!Array.isArray(catalog.songs)||catalog.songs.length>1000)invalid()
  const cover=async ref=>{
    if(typeof ref==='string')return ref
    const bytes=new Uint8Array(await (await get('cover',ref)).arrayBuffer())
    let binary=''
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
    return jpeg+btoa(binary)
  }
  const songs=[]
  for(const song of catalog.songs)songs.push(await mapArtwork(song,cover))
  const state=await mapOverrides(root.state,cover)
  const avatar=root.avatar===null?null:(await get('avatar',root.avatar)).slice(0,root.avatar.size,root.avatar.type)
  const core=createLearningBackup([],state,{createdAt:root.createdAt})
  return createCloudBackup(core,{...root.extras,createdAt:root.createdAt,catalog:{version:2,songs}},avatar)
}
