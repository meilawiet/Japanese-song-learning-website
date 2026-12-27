// Adapted for Windows from UTA Android 2.2.0 (c9979b0), per UTA-Shared/tasks/S2.md.
// 先按原编号匹配，再比原始音频摘要。只为大小匹配或同编号有音频的候选计算本机摘要，避免读完整个曲库。
const normalize = value => String(value || '').normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase()
const nameOf = song => JSON.stringify([normalize(song.title), normalize(song.artist)])
const digestOf = song => song.cloudAudio?.sha256 || song.audio?.sha256
const lyrics = song => JSON.stringify((song.lines || []).map(line=>line.text.trim()))

export async function localAudioHashes(local, incoming, digest) {
  const hashes = new Map()
  if (!digest) return hashes
  const sizes = new Set(incoming.map(song=>song.cloudAudio?.size ?? song.audio?.size).filter(Boolean))
  const audioIds = new Set(incoming.filter(digestOf).map(song=>song.id))
  for (const song of local) {
    if (song.audioBlob && (sizes.has(song.audioBlob.size) || audioIds.has(song.id))) hashes.set(song.id,await digest(song.audioBlob))
  }
  return hashes
}

// aliases 只在本次目录内使用，不能让外部快照指定本机歌曲的替代编号。
export function identifySongs(local, incoming, hashes = new Map()) {
  const aliases = new Map(), added = [], conflicts = [], matched = []
  // 分别索引，避免在手机上反复规范化整个曲库。不能用本机摘要替代同编号云端摘要。
  const byId=new Map(),byHash=new Map(),byName=new Map()
  function index(song){
    byId.set(song.id,song)
    const hash=hashes.get(song.id)||digestOf(song)
    for(const [map,key] of [[byHash,hash],[byName,nameOf(song)]]){
      if(!key)continue
      if(!map.has(key))map.set(key,[])
      map.get(key).push(song)
    }
  }
  local.forEach(index)
  for (const remote of incoming) {
    const id = remote.id
    let target=byId.get(id)
    const remoteHash=digestOf(remote)
    const localHash=target&&(hashes.get(id)||digestOf(target))
    const sameAudio=byHash.get(remoteHash)||[]
    const sameName=byName.get(nameOf(remote))||[]
    if (target && remoteHash && localHash && remoteHash!==localHash) {
      conflicts.push({id,title:remote.title,reason:'同编号的音频不同'})
      continue
    }
    if (!target && sameAudio.length===1) target=sameAudio[0]
    if (!target && !sameAudio.length && sameName.length===1 && normalize(remote.artist)
      && remote.lines?.length && lyrics(sameName[0])===lyrics(remote)
      && (sameName[0].lyricsOnly || remote.lyricsOnly)) target=sameName[0]
    if (!target && (sameAudio.length || sameName.length)) {
      // 单一候选仅用于预览本机掌握句数，不能作为合并或覆盖依据。
      conflicts.push({id,title:remote.title,reason:'疑似同曲或存在多个版本',
        candidate:!sameAudio.length&&sameName.length===1?sameName[0].id:undefined})
      continue
    }
    if (!target) {
      added.push(remote)
      index(remote)
      target=remote
    } else if (target.id!==id) {
      matched.push({id,title:remote.title,target:target.id})
    }
    aliases.set(id,target.id)
  }
  return {aliases,added,conflicts,matched}
}

// 只在两侧有效原文和顺序完全一致时按位置映射句子编号，避免副歌重句串位。
export function effectiveLines(song, progress) {
  const edits=progress?.lyricEditsBySong?.[song.id]
  return (song.lines||[]).map(line=>{
    const edit=edits?.[line.id]
    return {id:line.id,text:(typeof edit==='string'?edit:edit?.text)??line.text}
  })
}

