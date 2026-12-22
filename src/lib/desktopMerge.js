// Adapted for Windows from UTA Android 2.2.0 (c9979b0), per UTA-Shared/tasks/S2.md.
import {describeMasteredWord,masteredWordKey} from './desktopCollections.js'
import {MAX_PLAYLISTS,PLAYLISTS_STORAGE_KEY,playlistNameKey,validatePlaylistName} from './desktopCollections.js'
import {effectiveLines} from './desktopCloudIdentity.js'

// 每项独立计数。正数表示存在，负数表示明确撤销，缺项不代表删除。
export const MERGE_KEY='uta-cloud-merge-v1'
export const WORD_KEY='uta-mastered-words-v1'
export const MERGE_KEYS=[MERGE_KEY,WORD_KEY,PLAYLISTS_STORAGE_KEY]
const empty=()=>({version:1,lines:[],words:[],lists:[]})
const keyOfLine=row=>JSON.stringify([row.song,row.line])
const by=(rows,key)=>new Map(rows.map(row=>[key(row),row]))
const byId=rows=>by(rows,row=>row.id)
const stamp=(old,on,edited=false)=>{
  if(old && (old>0)===on && !edited)return old
  return (Math.abs(old||0)+1)*(on?1:-1)
}
const wins=(a,b)=>!a || Math.abs(b)>Math.abs(a) || (Math.abs(b)===Math.abs(a)&&b<a)
const invalid=()=>{throw Error('同步记录损坏或版本不支持，请保留本机资料。')}
const rev=n=>Number.isSafeInteger(n)&&n!==0&&Math.abs(n)<1000000000
const id=s=>typeof s==='string'&&s.length>0&&s.length<=256&&s.trim()===s
const songId=s=>id(s)&&s.startsWith('local-')
const record=v=>v&&typeof v==='object'&&!Array.isArray(v)
function rows(items,key,validate){
  if(!Array.isArray(items)||items.length>100000)invalid()
  const seen=new Set()
  for(const item of items){
    if(!record(item)||!rev(item.rev)||!validate(item))invalid()
    const k=key(item)
    if(seen.has(k))invalid()
    seen.add(k)
  }
}
function wordValue(word){
  const value=describeMasteredWord(word,word?.language)
  if(!value||Object.keys(value).some(k=>value[k]!==word[k])||Object.keys(word).length!==Object.keys(value).length)invalid()
  return value
}

// 在解析时拒绝畸形扩展；不能让未知版本或异常本地数据被当作空集合。
export function validateMerge(data,songs,progress){
  if(!record(data)||data.version!==1)invalid()
  rows(data.lines,keyOfLine,x=>songId(x.song)&&Number.isSafeInteger(x.line)&&typeof x.text==='string'&&x.text.length>0&&x.text.length<=500)
  rows(data.words,x=>masteredWordKey(x.word),x=>!!wordValue(x.word))
  rows(data.lists,x=>x.id,x=>{
    if(Object.keys(x).some(k=>!['id','name','createdAt','rev','members'].includes(k))||!id(x.id)||!validatePlaylistName([],x.name).ok||!Number.isSafeInteger(x.createdAt)||x.createdAt<0)return false
    rows(x.members,m=>m.id,m=>songId(m.id))
    return true
  })
  const active=data.lists.filter(x=>x.rev>0)
  if(active.length>MAX_PLAYLISTS||new Set(active.map(x=>playlistNameKey(x.name))).size!==active.length)invalid()
  // 快照中的版本证据必须能在同一份目录和学习核心找到对应项，防止错配撤销。
  if(songs){
    const index=new Map(songs.map(song=>[song.id,{
      lines:byId(effectiveLines(song,progress)),learned:new Set(progress.learnedBySong?.[song.id]||[])
    }]))
    for(const row of data.lines){
      const entry=index.get(row.song)
      if(!entry||entry.lines.get(row.line)?.text!==row.text||entry.learned.has(row.line)!==(row.rev>0))invalid()
    }
    for(const list of active)for(const member of list.members)if(!index.has(member.id))invalid()
  }
  return data
}

function read(storage,key,fallback){
  const raw=storage.getItem(key)
  return raw===null?fallback:JSON.parse(raw)
}
export function localCollections(storage){
  const words=read(storage,WORD_KEY,[]), lists=read(storage,PLAYLISTS_STORAGE_KEY,[])
  if(!Array.isArray(words)||!Array.isArray(lists)||lists.length>MAX_PLAYLISTS)invalid()
  for(const list of lists){
    if(!id(list?.id)||!validatePlaylistName([],list.name).ok||!Array.isArray(list.songIds)||!list.songIds.every(id))invalid()
  }
  // 旧词条可缺少可选释义等字段，沿用词本的规范化规则。
  const normalized=words.map(word=>describeMasteredWord(word,word?.language))
  if(normalized.some(word=>!word)||new Set(lists.map(x=>x.id)).size!==lists.length)invalid()
  return {words:normalized,lists}
}

function updateRows(before,now,key,make){
  const result=by(before,key)
  for(const [k,old] of result)if(!now.has(k)&&old.rev>0)result.set(k,{...old,rev:stamp(old.rev,false)})
  for(const [k,value] of now)result.set(k,make(value,result.get(k)))
  return [...result.values()]
}

// 本机编辑时立即保留撤销证据。移除整首歌、歌词被替换均不代表用户取消了句子掌握。
export function captureMerge(songs,progress,storage,save=false){
  // 损坏的本机进度不能被解释成用户主动取消了所有掌握。
  const learned=progress?.learnedBySong
  if(learned!==undefined&&(!record(learned)||Object.values(learned).some(ids=>!Array.isArray(ids)||!ids.every(Number.isSafeInteger))))invalid()
  const previous=validateMerge(read(storage,MERGE_KEY,empty()))
  const {words,lists}=localCollections(storage)
  const data=empty(), prior=by(previous.lines,keyOfLine)
  const validIds=new Set(songs.map(s=>s.id))
  for(const song of songs){
    const learned=new Set(progress?.learnedBySong?.[song.id]||[])
    for(const line of effectiveLines(song,progress)){
      const row={song:song.id,line:line.id,text:line.text}
      const last=prior.get(keyOfLine(row))
      const before=last?.text===line.text?last.rev:0
      if(before||learned.has(line.id))data.lines.push({...row,rev:stamp(before,learned.has(line.id))})
    }
  }
  data.words=updateRows(previous.words,by(words,masteredWordKey),x=>masteredWordKey(x.word),
    (word,old)=>({word,rev:stamp(old?.rev,true)}))
  data.lists=updateRows(previous.lists,byId(lists),x=>x.id,(list,old)=>{
    const current=new Map(list.songIds.filter(k=>validIds.has(k)).map(k=>[k,k]))
    const members=updateRows((old?.members||[]).filter(m=>validIds.has(m.id)),current,m=>m.id,
      (id,m)=>({id,rev:stamp(m?.rev,true)}))
    return {id:list.id,name:list.name,createdAt:list.createdAt||0,members,rev:stamp(old?.rev,true,old?.name!==list.name)}
  })
  // An absent desktop collection is not an explicit deletion.
  if(storage.getItem(WORD_KEY)===null)data.words=previous.words
  if(storage.getItem(PLAYLISTS_STORAGE_KEY)===null)data.lists=previous.lists.map(list=>({
    ...list,members:list.members.filter(m=>validIds.has(m.id))
  }))
  validateMerge(data)
  if(save){
    const value=JSON.stringify(data)
    if(storage.getItem(MERGE_KEY)!==value)storage.setItem(MERGE_KEY,value)
  }
  return data
}

function combine(local,incoming,key,conflicts,label){
  const result=by(local,key)
  for(const remote of incoming){
    const k=key(remote),old=result.get(k)
    if(old&&old.rev===-remote.rev)conflicts.push(label+'同时添加和移除，保留移除')
    if(wins(old?.rev,remote.rev))result.set(k,remote)
  }
  return [...result.values()]
}

function mergeLists(local,remote,aliases,conflicts){
  const out=byId(local)
  for(const source of remote){
    const old=out.get(source.id)
    const memberRows=source.members.filter(m=>aliases.has(m.id)).map(m=>({id:aliases.get(m.id),rev:m.rev}))
    const members=combine(old?.members||[],memberRows,x=>x.id,conflicts,'歌单成员')
    const incoming={id:source.id,name:source.name,createdAt:source.createdAt,rev:source.rev}
    let next=wins(old?.rev,source.rev)?incoming:old
    if(old&&source.rev===old.rev&&old.rev>0&&old.name!==source.name){
      conflicts.push('歌单同时改名，保留本机名称「'+old.name+'」')
    }
    if(old&&old.rev===-source.rev)conflicts.push('歌单存在删除冲突，保留删除')
    const others=[...out.values()].filter(x=>x.id!==source.id&&x.rev>0)
    if(next.rev>0&&(others.length>=MAX_PLAYLISTS||others.some(x=>playlistNameKey(x.name)===playlistNameKey(next.name)))){
      conflicts.push('歌单重名或达到上限，未采用「'+source.name+'」')
      if(!old)continue
      next=old
    }
    out.set(source.id,{...next,members})
  }
  return [...out.values()]
}

export function collectionWrites(data,localLists,syncedIds){
  const old=byId(localLists)
  const lists=data.lists.filter(x=>x.rev>0).map(x=>({
    id:x.id,name:x.name,createdAt:x.createdAt,customCoverUrl:old.get(x.id)?.customCoverUrl||'',
    songIds:[...new Set([...x.members.filter(m=>m.rev>0).map(m=>m.id),
      ...(syncedIds?(old.get(x.id)?.songIds||[]).filter(k=>!syncedIds.has(k)):[])])]
  }))
  return {
    [MERGE_KEY]:JSON.stringify(data),
    [WORD_KEY]:JSON.stringify(data.words.filter(x=>x.rev>0).map(x=>x.word)),
    [PLAYLISTS_STORAGE_KEY]:JSON.stringify(lists)
  }
}

// 按句核对核心进度与扩展状态；旧客户端仅提供正向证据，不允许空数组抹掉本机。
export function planMerge(songs,progress,inspection,identity,storage){
  const current=captureMerge(songs,progress,storage)
  const remote=inspection.extras?.syncV2===undefined?empty():validateMerge(inspection.extras.syncV2)
  const {aliases}=identity
  const conflicts=[]
  const catalog=byId(songs), evidence=by(remote.lines,keyOfLine)
  const incoming=[],affected=new Set()
  for(const source of inspection.manifest.songs){
    const target=catalog.get(aliases.get(source.id))
    if(!target)continue
    const here=effectiveLines(target,progress),there=effectiveLines(source,inspection.manifest.progress)
    if(here.length!==there.length||here.some((line,i)=>line.text!==there[i].text)){
      conflicts.push(source.title+' · 歌词有差异，保留本机进度')
      continue
    }
    const learned=new Set(inspection.manifest.progress.learnedBySong?.[source.id]||[])
    for(const [i,line] of there.entries()){
      const row=evidence.get(keyOfLine({song:source.id,line:line.id}))
      if(row&&(row.text!==line.text||(row.rev>0)!==learned.has(line.id)))invalid()
      if(!row&&!learned.has(line.id))continue
      affected.add(target.id)
      incoming.push({song:target.id,line:here[i].id,text:here[i].text,rev:row?.rev||1})
    }
  }
  const data={version:1,
    lines:combine(current.lines,incoming,keyOfLine,conflicts,'句子'),
    words:combine(current.words,remote.words.map(x=>({word:wordValue(x.word),rev:x.rev})),x=>masteredWordKey(x.word),conflicts,'熟词'),
    lists:mergeLists(current.lists,remote.lists,aliases,conflicts)}
  validateMerge(data)
  const learnedBySong={...progress.learnedBySong}
  let learned=0,removed=0
  const sets=new Map([...affected].map(id=>[id,new Set(learnedBySong[id]||[])]))
  for(const row of data.lines){
    const set=sets.get(row.song)
    if(!set)continue
    if(row.rev>0&&!set.has(row.line)){set.add(row.line);learned++}
    if(row.rev<0&&set.delete(row.line))removed++
  }
  for(const [id,set] of sets)learnedBySong[id]=[...set]
  const {lists}=localCollections(storage)
  // 仅对可同步歌曲应用成员变化，不删本机项目歌和目录外的本地引用。
  const writes=collectionWrites(data,lists,new Set(catalog.keys()))
  if(!inspection.extras?.syncV2){
    delete writes[WORD_KEY]
    delete writes[PLAYLISTS_STORAGE_KEY]
  }
  const count=(rows,old,key)=>{
    const prior=by(old,key)
    return rows.filter(x=>x.rev<0&&prior.get(key(x))?.rev>0).length
  }
  const oldLists=byId(current.lists)
  return {learnedBySong,writes,summary:{learned,removed,conflicts,
    words:data.words.filter(x=>x.rev>0).length,removedWords:count(data.words,current.words,x=>masteredWordKey(x.word)),
    lists:data.lists.filter(x=>x.rev>0).length,removedLists:count(data.lists,current.lists,x=>x.id),
    removedMembers:data.lists.reduce((n,x)=>n+count(x.members,oldLists.get(x.id)?.members||[],m=>m.id),0)}}
}

