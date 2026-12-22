import test from 'node:test'
import assert from 'node:assert/strict'
import {validateMerge,captureMerge,MERGE_KEY,WORD_KEY,planMerge} from '../src/lib/desktopMerge.js'
import {identifySongs} from '../src/lib/desktopCloudIdentity.js'
import {PLAYLISTS_STORAGE_KEY} from '../src/lib/desktopCollections.js'
import {createLearningBackup,createCloudBackup,inspectCloudBackup,importCloudSongs,BACKUP_STORAGE_KEYS} from './windowsMergeAdapter.mjs'

const song={id:'local-a',title:'Test',artist:'Example',lyricsOnly:true,audio:null,lines:[{id:0,text:'甲',translation:'',start:0}]}
const progress={learnedBySong:{'local-a':[0]},corrections:{},favoriteSongIds:[],reviewItems:[],meaningOverrides:{}}
const base={version:1,lines:[{song:song.id,line:0,text:'甲',rev:1}],words:[],lists:[]}
function storage(){
  const m=new Map()
  return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}
}
function file(syncV2){
  const core=createLearningBackup([],{progress,annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}})
  return createCloudBackup(core,{version:3,catalog:{version:2,songs:[song]},profile:{nickname:'Test'},chats:[],syncV2})
}
test('legacy v3, extension integrity, negative mismatch, duplicate, bounds',async()=>{
  assert.equal((await inspectCloudBackup(file())).extras.syncV2,undefined)
  for(const value of [null,{...base,version:2},{...base,lines:[...base.lines,...base.lines]},...[-2,1e9,0].map(rev=>({...base,lines:[{...base.lines[0],rev}]}))])
    await assert.rejects(inspectCloudBackup(file(value)))
  const bad=Buffer.from(await file(base).arrayBuffer())
  const pos=bad.indexOf('"words":')
  bad.write('"lines":',pos)
  await assert.rejects(inspectCloudBackup(new Blob([bad])))
})
test('alternate encoding, same ID mismatch and multiple candidates are not merged',()=>{
  const audio=(id,sha256)=>({...song,id,lyricsOnly:false,cloudAudio:{sha256}})
  const a=audio('local-a','a'),b=audio('local-b','b')
  assert.equal(identifySongs([a],[b]).conflicts.length,1)
  assert.equal(identifySongs([a],[{...b,id:a.id}]).aliases.size,0)
  assert.equal(identifySongs([a,{...a,id:'local-c'}],[{...b,cloudAudio:a.cloudAudio}]).conflicts.length,1)
})
test('offline changes keep tombstones, song or lyric replacement is not a cancellation',()=>{
  const s=storage()
  captureMerge([song],progress,s,true)
  const no={learnedBySong:{'local-a':[]}}
  assert.equal(captureMerge([song],no,s,true).lines[0].rev,-2)
  assert.equal(captureMerge([song],progress,s,true).lines[0].rev,3)
  assert.equal(captureMerge([song],{...no,lyricEditsBySong:{'local-a':{0:'乙'}}},s).lines.length,0)
  assert.equal(captureMerge([],no,s).lines.length,0)
})
test('simultaneous rename, local cover and unknown collections preserved',()=>{
  const list={id:'l',name:'甲',rev:2,createdAt:1,members:[]}
  const s=storage()
  s.setItem(MERGE_KEY,JSON.stringify({...base,lists:[list],words:[{word:{surface:'空',reading:'そら',language:'ja',dictionary_form:'空',meaning:'sky'},rev:1}]}))
  assert.equal(captureMerge([song],progress,s).words[0].rev,1)
  s.setItem(PLAYLISTS_STORAGE_KEY,JSON.stringify([{...list,songIds:[],customCoverUrl:'local'}]))
  const incoming={manifest:{songs:[song],progress},extras:{syncV2:{...base,lists:[{...list,name:'乙'}]}}}
  const result=planMerge([song],{...progress,lyricEditsBySong:{'local-a':{0:'乙'}}},incoming,identifySongs([song],[song]),s)
  assert.equal(result.summary.conflicts.length,2)
  const saved=JSON.parse(result.writes[PLAYLISTS_STORAGE_KEY])[0]
  assert.equal(saved.name,'甲')
  assert.equal(saved.customCoverUrl,'local')
})
test('changed preview refuses writes and failed commit rolls back additions',async()=>{
  const s=storage(), incoming=await inspectCloudBackup(file(base))
  let songs=[]
  const opts={storage:s,loadSongs:async()=>songs,replaceSongs:async next=>{songs=next}}
  const expected=await importCloudSongs(incoming,{...opts,preview:true})
  s.setItem(WORD_KEY,'[]')
  await assert.rejects(importCloudSongs(incoming,{...opts,merge:true,expected}),/重新预览/)
  const set=s.setItem
  s.setItem=(k,v)=>{if(k===BACKUP_STORAGE_KEYS.progress)throw Error('quota');set(k,v)}
  await assert.rejects(importCloudSongs(incoming,{...opts,merge:true}),/quota/)
  assert.deepEqual(songs,[])
  assert.equal(s.getItem(MERGE_KEY),null)
  assert.equal(s.getItem(WORD_KEY),'[]')
})
