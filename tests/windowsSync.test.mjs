import { test } from 'node:test'
import assert from 'node:assert/strict'
import { synchronize, markDirty, readSyncState, nextSyncDelay, recordUpload } from '../src/lib/desktopSync.js'

function fixture() {
  const map=new Map(), files=[]
  const storage={getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value)}
  const config={url:'https://test.invalid/',username:'a',auto:true,mode:'realtime'}
  const data={songs:[{id:'a',title:'Test',artist:'A'}]}
  return {config,storage,files,map,automatic:true,create:async()=>data,list:async()=>files.slice(),
    download:async()=>data,inspect:async manifest=>({cloudCatalog:true,manifest}),
    upload:async()=>{throw Error('unexpected upload')}}
}
test('review only, no new IDs, missing snapshot or empty library never PUT',async()=>{
  const o=fixture()
  o.files.push({name:'UTA-phone.uta-backup'})
  assert.equal((await synchronize({...o,reviewOnly:true})).pending,undefined)
  o.files.pop()
  await synchronize({...o,reviewOnly:true})
  await synchronize({...o,create:async()=>({songs:[]})})
})
test('manual upload cannot swallow pending or lose a newer revision',async()=>{
  const o=fixture()
  o.files.push({name:'UTA-phone.uta-backup'})
  o.download=async()=>({songs:[{id:'b',title:' ＴＥＳＴ ',artist:'a'}]})
  const r=await synchronize(o)
  assert.deepEqual(r.diff.similar,['b'])
  recordUpload(o.config,'UTA-own.uta-backup',o.storage)
  assert.equal(readSyncState(o.config,o.storage).pending.key,r.pending.key)
  assert.equal(readSyncState({...o.config,username:'other'},o.storage).pending,undefined)
  markDirty(o.config,o.storage)
  o.download=async()=>{throw Error('offline')}
  await assert.rejects(synchronize(o))
  assert.ok(readSyncState(o.config,o.storage).outbox)
  assert.ok(readSyncState(o.config,o.storage).pending)
})
test('second listing changes, scheduled pause, max 20 entries',async()=>{
  const o=fixture()
  let n=0
  o.list=async()=>n++===0?[]:[{name:'UTA-new.uta-backup'}]
  await synchronize(o)
  assert.equal(nextSyncDelay({auto:true,startup:true,syncSeconds:0},0,100),null)
  for(let i=0;i<25;i++) await synchronize({...o,reviewOnly:true})
  assert.equal(readSyncState(o.config,o.storage).log.length,20)
})

const lyrics={id:'local-a',artist:'UTA  Test',title:'Ａ 歌',lyricsOnly:true,lines:[{id:1,text:' 甲 '},{id:2,text:'乙'}]}
const alias={...lyrics,id:'local-b',title:'a　歌',artist:'uta test',lines:[{id:7,text:'甲'},{id:9,text:'乙'}]}
const audio={...lyrics,lyricsOnly:false,audioBlob:new Blob(['sound'])}
const byAudio={...alias,title:'Another title',lyricsOnly:false,cloudAudio:{size:5,sha256:'1'.repeat(64)}}
function scan(local,remote){
  const o=fixture()
  o.files.push({name:'UTA4-2026-12-25T10-00-00-000Z-a'+'a'.repeat(32)+'-abcdef01.uta-backup',size:120})
  o.reviewOnly=true
  o.create=async()=>({songs:local})
  o.download=async()=>({songs:remote})
  o.digestAudio=async blob=>blob===audio.audioBlob?'1'.repeat(64):'2'.repeat(64)
  return o
}
test('scan skips unique audio or normalized lyrics aliases, counts only new songs in mixed snapshots',async()=>{
  for(const [local,remote] of [[lyrics,alias],[audio,byAudio],[audio,alias]]){
    const one=scan([local],[remote])
    assert.equal((await synchronize(one)).pending,undefined)
    assert.equal(readSyncState(one.config,one.storage).seen.length,1)
    const fresh={...lyrics,id:'local-fresh',title:'New'}
    const result=await synchronize(scan([local],[remote,fresh]))
    assert.deepEqual(result.diff.added,[fresh])
    assert.equal(result.pending.count,1)
    assert.equal(result.pending.similar,0)
  }
})
test('changed lyrics, ambiguous matches and same ID with conflicting audio all require review before upload',async()=>{
  for(const [local,remote] of [
    [[lyrics],{...alias,lines:alias.lines.toReversed()}],
    [[lyrics,{...lyrics,id:'local-c'}],alias],
    [[audio],{...byAudio,id:audio.id,cloudAudio:{size:6,sha256:'2'.repeat(64)}}],
    [[audio,{...audio,id:'local-c'}],byAudio],
    [[{...lyrics,artist:''}],{...alias,artist:''}]
  ]){
    const o=scan(local,[remote])
    const result=await synchronize({...o,reviewOnly:false})
    assert.equal(result.pending.count,0)
    assert.deepEqual(result.diff.similar,[remote.id])
    assert.equal(readSyncState(o.config,o.storage).seen.length,0)
  }
})
test('legacy pending snapshots recheck once, retry after failure and clear when an alias is confirmed',async()=>{
  const o=scan([lyrics],[alias])
  const conflict={...alias,lines:alias.lines.toReversed()}
  await synchronize({...o,download:async()=>({songs:[conflict]})})
  const [slot]=o.map.keys()
  const legacy=readSyncState(o.config,o.storage)
  delete legacy.pending.identityChecked
  o.storage.setItem(slot,JSON.stringify(legacy))
  await assert.rejects(synchronize({...o,inspect:async()=>{throw Error('invalid')}}),/invalid/)
  assert.deepEqual(readSyncState(o.config,o.storage).pending,legacy.pending)
  assert.equal((await synchronize(o)).pending,undefined)
  assert.equal(readSyncState(o.config,o.storage).seen.length,1)
  o.storage.setItem(slot,JSON.stringify(legacy))
  let reads=0
  o.download=async()=>{reads++;return {songs:[conflict]}}
  assert.equal((await synchronize(o)).pending.identityChecked,true)
  await synchronize(o)
  assert.equal(reads,1)
  markDirty(o.config,o.storage)
  await synchronize(o)
  await synchronize({...o,automatic:false})
  assert.equal(reads,3)
})
