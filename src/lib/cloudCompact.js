import { checkHeaderKeys, createCloudBackup, inspectCloudBackup } from './cloudBackup.js'
import { createLearningBackup } from './learningBackup.js'

const MiB=1024*1024
const limits={catalog:17*MiB,cover:375000,avatar:10*MiB}
const object=v=>v!==null && typeof v==='object' && !Array.isArray(v)
const urlPrefix='data:image/jpeg;base64,'
const invalid=()=>{throw Error('精简快照或关联附件无效，请保留原件并检查云目录。')}
export const compactSupported=()=>typeof CompressionStream==='function' && typeof DecompressionStream==='function' && !!globalThis.crypto?.subtle

async function hash(blob){
  const bytes=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
}
async function zip(value,limit){
  const raw=new Blob([JSON.stringify(value)])
  if(raw.size>limit)invalid()
  const file=await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob()
  if(file.size>limit+MiB)invalid()
  return file
}
async function unzip(blob,limit){
  if(!(blob instanceof Blob)||!blob.size||blob.size>limit+MiB)invalid()
  const reader=blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const parts=[]
  let size=0
  try{
    while(true){
      const {value,done}=await reader.read()
      if(done)break
      size+=value.length
      if(size>limit)invalid()
      parts.push(value)
    }
  }finally{await reader.cancel().catch(()=>{})}
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await new Blob(parts).arrayBuffer())
  const value=JSON.parse(text)
  checkHeaderKeys(text)
  return value
}
async function covers(songs,state,convert){
  if(!Array.isArray(songs)||songs.length>1000||!object(state.artworkOverrides))invalid()
  let total=0
  for(const entry of [...songs,...Object.values(state.artworkOverrides)]){
    if(!object(entry))invalid()
    const url=entry.artworkUrl
    if(url==null||url==='')continue
    if(typeof url==='string'&&!url.startsWith('data:'))continue
    const size=typeof url==='string'?(url.length-urlPrefix.length)*3/4-(url.endsWith('==')?2:url.endsWith('=')?1:0):url.size
    if(!Number.isSafeInteger(size)||size<=0||(total+=size)>24*MiB)invalid()
    entry.artworkUrl=await convert(url)
  }
}
function validateRoot({version,createdAt,state,extras}){
  if(version!==4 || typeof createdAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(createdAt)||!Number.isFinite(Date.parse(createdAt)) ||
    !object(state)||!object(extras)||['version','createdAt','songs'].some(k=>Object.hasOwn(state,k))||
    ['version','createdAt','coreSize','avatarSize','avatarType','catalog'].some(k=>Object.hasOwn(extras,k))||
    !['progress','annotations','aiReviews','sentenceExplanations','artworkOverrides'].every(k=>object(state[k])))invalid()
}
export async function expandCompact(file,loadByName){
  if(!compactSupported())throw Error('此设备无法读取 v4 精简快照，请使用兼容 v3。')
  const root=await unzip(file,32*MiB)
  validateRoot(root)
  const cache=new Map()
  async function get(kind,ref){
    if(!object(ref)||typeof ref.sha256!=='string'||!/^[a-f0-9]{64}$/.test(ref.sha256)||
      !Number.isSafeInteger(ref.size)||ref.size<=0||ref.size>limits[kind])invalid()
    if(Object.keys(ref).some(key=>key!=='size'&&key!=='sha256'&&!(kind==='avatar'&&key==='type')))invalid()
    const name='_uta-'+kind+'-'+ref.sha256+'.bin'
    let blob=cache.get(name)
    if(!blob){
      blob=await loadByName(name,{name,size:ref.size,sha256:ref.sha256})
      if(!(blob instanceof Blob)||blob.size!==ref.size||await hash(blob)!==ref.sha256)invalid()
      cache.set(name,blob)
    }
    if(blob.size!==ref.size)invalid()
    return blob
  }
  const catalog=await unzip(await get('catalog',root.catalog),16*MiB)
  if(catalog?.version!==2)invalid()
  await covers(catalog.songs,root.state,async ref=>{
    const bytes=new Uint8Array(await (await get('cover',ref)).arrayBuffer())
    if(bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)invalid()
    let raw=''
    for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
    const url=urlPrefix+btoa(raw)
    if(url.length>500000)invalid()
    return url
  })
  let avatar=null
  if(root.avatar!==null){
    if(!['image/jpeg','image/png','image/webp','image/gif'].includes(root.avatar?.type))invalid()
    const blob=await get('avatar',root.avatar)
    avatar=blob.slice(0,blob.size,root.avatar.type)
  }
  // Reuse the v3 field, image and learning-core checks before any import.
  const expanded=createCloudBackup(createLearningBackup([],root.state),
    {...root.extras,version:3,createdAt:root.createdAt,catalog},avatar)
  await inspectCloudBackup(expanded)
  return expanded
}

export async function packCompact(backup,descriptors){
  if(!compactSupported())throw Error('当前环境不支持精简备份，请改用兼容 v3。')
  const {state,extras}=structuredClone({state:backup.state,extras:backup.extras})
  const songs=structuredClone(descriptors),assets=new Map()
  const root={version:4,createdAt:new Date().toISOString(),catalog:null,avatar:null,state,extras}
  validateRoot(root)
  async function add(kind,blob){
    if(!blob.size||blob.size>limits[kind])invalid()
    const sha256=await hash(blob)
    assets.set('_uta-'+kind+'-'+sha256+'.bin',blob)
    return {sha256,size:blob.size}
  }
  await covers(songs,state,async url=>{
    if(typeof url!=='string'||!url.startsWith(urlPrefix)||url.length>500000)invalid()
    const bytes=Uint8Array.from(atob(url.slice(urlPrefix.length)),c=>c.charCodeAt(0))
    if(bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)invalid()
    return add('cover',new Blob([bytes]))
  })
  root.catalog=await add('catalog',await zip({version:2,songs},16*MiB))
  if(backup.avatar)root.avatar={...await add('avatar',backup.avatar),type:backup.avatar.type}
  return {file:await zip(root,32*MiB),assets}
}
