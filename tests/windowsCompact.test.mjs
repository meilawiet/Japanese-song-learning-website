import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync, gunzipSync } from 'node:zlib'
import { expandCompact, packCompact } from '../src/lib/cloudCompact.js'
import { inspectCloudBackup } from '../src/lib/cloudBackup.js'
import { synchronize, readSyncState } from '../src/lib/desktopSync.js'
import { ownerId, selectableSources, historyBytes, remember, nutstoreMode, matchingVersion } from '../src/lib/desktopHistory.js'

const state={progress:{learnedBySong:{},favoriteSongIds:[],reviewItems:[],corrections:{},meaningOverrides:{}},
  annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}}
const extras={profile:{nickname:'Test'},chats:[],studyStats:{version:1,totalMs:123,days:['2026-12-24']}}
const song={id:'local-test',title:'Test',artist:'UTA',lines:[{id:0,text:'test',start:null,translation:''}],lyricsOnly:true,audio:null}
const config={url:'https://dav.jianguoyun.com/dav/test/',username:'synthetic'}
const memory=()=>{
  const data=new Map()
  return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)}
}

test('compact snapshots retain the catalog across edits and reject corrupt or unsupported data',async()=>{
  const {file,assets}=await packCompact({state,extras},[song])
  const get=name=>assets.get(name)
  const root=JSON.parse(gunzipSync(await file.arrayBuffer()))
  const changed=structuredClone(state)
  changed.progress.learnedBySong[song.id]=[0]
  const next=await packCompact({state:changed,extras},[song])
  assert.deepEqual([...assets.keys()],[...next.assets.keys()])
  const result=await inspectCloudBackup(await expandCompact(next.file,get))
  assert.deepEqual(result.extras.studyStats,extras.studyStats)
  assert.deepEqual(result.manifest.progress.learnedBySong[song.id],[0])
  await assert.rejects(expandCompact(file,()=>null))
  await assert.rejects(expandCompact(file,()=>new Blob([new Uint8Array(root.catalog.size)])))
  await assert.rejects(expandCompact(file.slice(0,-1),get))
  for(const patch of [{version:5},{catalog:{...root.catalog,path:'../test'}},{state:{...state,songs:[song]}},
    {extras:{...extras,studyStats:{...extras.studyStats,totalMs:-1}}},{extras:{...extras,coreSize:0}}]){
    await assert.rejects(expandCompact(new Blob([gzipSync(JSON.stringify({...root,...patch}))]),get))
  }
})

test('dual format checks discover missed v4, keep failed downloads pending and reupload on switch or disappearance',async()=>{
  const storage=memory(),files=[],uploads=[]
  const opts={storage,config:{...config},list:async()=>files,create:async()=>({songs:[song]}),
    inspect:async()=>({cloudCatalog:true,manifest:{songs:[song]}}),download:async()=>{throw Error('missing')},
    upload:async()=>{
      const name=(opts.config.compact?'UTA4-':'UTA-')+uploads.length+'.uta-backup'
      files.push({name});uploads.push(name)
      return name
    }}
  await synchronize(opts)
  await synchronize(opts)
  assert.equal(uploads.length,1)
  files.push({name:'UTA4-new.uta-backup'})
  await assert.rejects(synchronize(opts),/missing/)
  assert.ok(!readSyncState(opts.config,storage).seen.some(key=>key.includes('UTA4-new')))
  opts.download=async()=>true
  opts.config.compact=true
  await synchronize(opts)
  assert.equal(uploads.length,2)
  files.pop()
  await synchronize(opts)
  assert.equal(uploads.length,3)
})

test('other-source selection rejects local, pending, duplicates, unknown names, weak versions, receipts and attachments',()=>{
  const storage=memory(),owner=ownerId(storage,true)
  const other='a'+'1'.repeat(32)
  const file={name:'UTA4-2026-12-24T10-00-00-000Z-'+other+'-01234567.uta-backup',size:32,modified:new Date().toUTCString(),etag:'"ok"'}
  const groups=(files,pending)=>selectableSources(files,config,storage,pending)
  assert.deepEqual(groups([file]).get(other),[file])
  const asset={...file,name:'_uta-cover-'+'0'.repeat(64)+'.bin'}
  assert.equal(historyBytes([file,asset,asset]).cover,32)
  assert.equal(groups([file],file.name).size,0)
  assert.equal(groups([file,file]).size,0)
  assert.equal(groups([asset,{...file,name:file.name.replace(other,owner)},{...file,etag:'W/"weak"'},{...file,name:'UTA-old.uta-backup'}]).size,0)
  remember(config,storage,file.name,{verified:false})
  assert.equal(groups([file]).size,0)
  assert.ok(matchingVersion('ok','"ok"',config))
  assert.ok(!matchingVersion('"ok"','ok',config))
  for(const url of ['https://dav.jianguoyun.com:8443/','https://dav.jianguoyun.com.invalid/','http://dav.jianguoyun.com/'])
    assert.equal(nutstoreMode({url}),false)
})
