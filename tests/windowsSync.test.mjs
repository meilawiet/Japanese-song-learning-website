import { test } from 'node:test'
import assert from 'node:assert/strict'
import { synchronize, markDirty, readSyncState, nextSyncDelay, recordUpload } from '../src/lib/desktopSync.js'

function fixture() {
  const map=new Map(), files=[]
  const storage={getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value)}
  const config={url:'https://test.invalid/',username:'a',auto:true,mode:'realtime'}
  const data={songs:[{id:'a',title:'Test',artist:'A'}]}
  return {config,storage,files,automatic:true,create:async()=>data,list:async()=>files.slice(),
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
