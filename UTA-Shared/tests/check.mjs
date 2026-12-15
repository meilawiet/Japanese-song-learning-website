// 使用目标工作区的真实快照解析器，测试数据只在内存中生成。
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const load=name=>import(pathToFileURL(resolve('src/lib',name+'.js')))
const {inspectCloudBackup}=await load('cloudBackup')
const {song,expected}=JSON.parse(readFileSync(new URL('../fixtures/one-song.json',import.meta.url)))
function frame(tag,body){
  const bytes=Buffer.from(JSON.stringify(body))
  const length=Buffer.alloc(4)
  length.writeUInt32LE(bytes.length)
  return Buffer.concat([Buffer.from(tag+'\n'),length,bytes])
}
const createdAt='2026-01-01T00:00:00.000Z'
const progress={learnedBySong:{[song.id]:[0]},reviewItems:[],favoriteSongIds:[],corrections:{},meaningOverrides:{}}
const core=frame('UTA-LEARNING-BACKUP',{version:1,createdAt,songs:[],progress,annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}})
const header=frame('UTA-CLOUD-BACKUP',{version:3,createdAt,coreSize:core.length,avatarSize:0,avatarType:'',catalog:{version:2,songs:[song]},profile:{nickname:'Test'},chats:[],ai:{base_url:'',model:''}})
const file=new Blob([header,core])
const {manifest}=await inspectCloudBackup(file)
assert.deepEqual(manifest.songs.map(s=>s.id),[song.id])
assert.deepEqual(manifest.progress.learnedBySong[song.id],expected.learned)
await assert.rejects(()=>inspectCloudBackup(file.slice(0,-1)))
if(process.argv[2]==='android'){
  const {planCloudSongImport}=await load('cloudSongImport')
  const local={progress:{learnedBySong:{[song.id]:[]}}}
  assert.equal(planCloudSongImport([],{progress:{}},manifest).added,expected.added)
  const repeat=planCloudSongImport([song],local,manifest)
  assert.equal(repeat.added,expected.repeatAdded)
  assert.deepEqual(repeat.state.progress.learnedBySong[song.id],[])
}
console.log('PASS snapshot / progress / truncated file',process.argv[2]||'reader')

