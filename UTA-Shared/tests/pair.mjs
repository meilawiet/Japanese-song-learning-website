// 离线比对安卓或 Windows 真实编码器生成的同内容样例。所有文件只在内存读取。
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'

const [target,path]=process.argv.slice(2)
const {files,producer}=JSON.parse(readFileSync(path||new URL('../fixtures/android-pair.json',import.meta.url)))
const {song,expected}=JSON.parse(readFileSync(new URL('../fixtures/one-song.json',import.meta.url)))
const data=new Map()
assert.ok(['android','windows'].includes(producer))
assert.equal(files.length,5)
for(const {name,base64,size,sha256} of files){
  const raw=Buffer.from(base64,'base64')
  assert.equal(raw.length,size)
  assert.equal(createHash('sha256').update(raw).digest('hex'),sha256)
  assert.ok(!data.has(name))
  data.set(name,raw)
}
function snapshot(prefix){
  const matches=files.filter(f=>f.name.startsWith(prefix))
  assert.equal(matches.length,1)
  const name=matches[0].name
  assert.ok(/^UTA4?-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[aw][a-f0-9]{32}-[a-f0-9]{8}\.uta-backup$/.test(name))
  assert.equal(name.slice(0,-'.uta-backup'.length).split('-').at(-2)[0],producer==='android'?'a':'w')
  return data.get(name)
}
function frame(bytes,tag){
  const magic=Buffer.from(tag+'\n')
  assert.deepEqual(bytes.subarray(0,magic.length),magic)
  const start=magic.length+4,end=start+bytes.readUInt32LE(magic.length)
  assert.ok(end<=bytes.length)
  return [JSON.parse(bytes.subarray(start,end)),bytes.subarray(end)]
}
function asset(kind,ref){
  const buf=data.get('_uta-'+kind+'-'+ref.sha256+'.bin')
  assert.equal(buf?.length,ref.size)
  return buf
}
const unpack=buf=>JSON.parse(gunzipSync(buf,{maxOutputLength:1024*1024}))
const v3=snapshot('UTA-'),v4=snapshot('UTA4-')
const [header,tail]=frame(v3,'UTA-CLOUD-BACKUP')
const [core,rest]=frame(tail.subarray(0,header.coreSize),'UTA-LEARNING-BACKUP')
assert.equal(rest.length,0)
assert.equal(header.version,3)
assert.equal(core.version,1)
assert.deepEqual(core.songs,[])
const compact=unpack(v4)
assert.equal(compact.version,4)
const catalog=unpack(asset('catalog',compact.catalog))
assert.equal(catalog.version,2)
assert.equal(catalog.songs.length,1)
const item=catalog.songs[0]
const cover=asset('cover',item.artworkUrl),avatar=asset('avatar',compact.avatar)
assert.equal(header.avatarSize,avatar.length)
assert.deepEqual(tail.subarray(header.coreSize),avatar)
assert.equal(header.avatarType,compact.avatar.type)
item.artworkUrl='data:image/jpeg;base64,'+cover.toString('base64')
assert.deepEqual(header.catalog,catalog)
assert.equal(item.id,song.id)
assert.equal(item.lyricsOnly,true)
assert.equal(item.audio,null)
assert.deepEqual(item.lines,song.lines)
assert.deepEqual(core.progress,compact.state.progress)
assert.deepEqual(core.progress.learnedBySong[song.id],expected.learned)
assert.deepEqual(header.studyStats,compact.extras.studyStats)
console.log('PASS',producer,'v3 / v4 双格式样例、目录、封面、头像及进度')

// 可选参数让同一份固定样例经过目标客户端的真实解析器。
if(target){
  const load=f=>import(pathToFileURL(resolve(f)))
  const api=target==='android'?{...await load('src/lib/cloudCompact.js'),...await load('src/lib/cloudBackup.js')}:await load(target)
  const get=name=>data.has(name)?new Blob([data.get(name)]):null
  for(const file of [new Blob([v3]),await api.expandCompact(new Blob([v4]),get)]){
    const result=await api.inspectCloudBackup(file)
    assert.deepEqual(result.manifest.songs.map(s=>s.id),[song.id])
    assert.deepEqual(result.manifest.progress.learnedBySong[song.id],expected.learned)
    assert.equal(result.manifest.songs[0].artworkUrl,item.artworkUrl)
    assert.deepEqual(Buffer.from(await result.avatar.arrayBuffer()),avatar)
  }
  console.log('PASS 客户端读回',target)
}
