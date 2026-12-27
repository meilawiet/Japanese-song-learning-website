import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { _electron as electron } from 'playwright'
import { packCompact } from '../src/lib/cloudCompact.js'
import { DESKTOP_THEMES } from '../src/lib/desktopThemes.js'
import { createLearningBackup } from '../src/lib/learningBackup.js'
import { createCloudBackup, inspectCloudBackup } from '../src/lib/cloudBackup.js'

const root = process.cwd(), home = process.env.UTA_DESKTOP_TEST_SOURCE ? path.resolve(process.env.UTA_DESKTOP_TEST_SOURCE) : path.join(root, 'work', 'win-s1-qa')
assert.equal(path.dirname(home), path.join(root, 'work'))
const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version
const files=new Map()
const epoch=Date.now()-120000
const fakeDates=new Map()
let dropPut=false, corruptRead=false, race=false, seq=0
const stamp=name=>'"tag-'+fakeDates.get(name)+'"'
function setFile(name,data){
  fakeDates.set(name,++seq)
  files.set(name,data)
}
let selectedName=null
let release,gateStarted=false
const gate=new Promise(resolve=>release=resolve)
const requests = [], failures = []
let client, page
function xmlEntry(name, body) {
  return `<d:response><d:href>/uta/${name}</d:href><d:propstat><d:prop><d:getetag>${stamp(name)}</d:getetag><d:getlastmodified>${new Date(epoch+1000*(fakeDates.get(name)||0)).toUTCString()}</d:getlastmodified><d:getcontentlength>${body.length}</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
}
const mock = createServer(async (request, response) => {
  requests.push({ method: request.method, url: request.url })
  if (request.headers.authorization !== 'Basic ' + Buffer.from('mock-user:mock-password').toString('base64')) { response.writeHead(401); response.end(); return }
  const name = decodeURIComponent(request.url.slice('/uta/'.length))
  if (request.method === 'PROPFIND') {
    if (name && !files.has(name)) { response.writeHead(404); response.end(); return }
    const entries = name ? [[name, files.get(name)]] : [...files]
    response.writeHead(207, { 'content-type': 'application/xml' })
    response.end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${entries.map(([key, body]) => xmlEntry(key, body)).join('')}</d:multistatus>`)
  } else if (request.method === 'PUT') {
    if (files.has(name)) { response.writeHead(412); response.end(); return }
    assert.equal(request.headers['if-none-match'], '*')
    const chunks = []; for await (const chunk of request) chunks.push(chunk)
    if(!gateStarted && name.endsWith('.uta-backup')){gateStarted=true;await gate}
    setFile(name,Buffer.concat(chunks))
    if(dropPut && name.endsWith('.uta-backup')){dropPut=false; response.destroy();return}
    response.writeHead(201); response.end()
  } else if(request.method==='DELETE'){
    if(selectedName!==name)assert.match(name,/^UTA4?-.*-w[a-f0-9]{32}-[a-f0-9]{8}\.uta-backup$/)
    assert.equal(request.headers['if-match'],stamp(name))
    if(race){race=false; response.writeHead(412);response.end();return}
    files.delete(name);response.writeHead(204);response.end()
  } else if (request.method === 'GET') {
    if (!files.has(name)) { response.writeHead(404); response.end(); return }
    const body = Buffer.from(files.get(name))
    if(request.headers['if-match'])assert.equal(request.headers['if-match'],stamp(name))
    if(corruptRead&&name.endsWith('.uta-backup'))body[body.length-1]^=1
    response.writeHead(200, { 'content-length': body.length,etag:stamp(name) }); response.end(body)
  } else { response.writeHead(405); response.end() }
})
mock.listen(0, '127.0.0.1'); await once(mock, 'listening')
const origin = `http://127.0.0.1:${mock.address().port}`
const config = { url: 'https://cross-platform.invalid/uta/', username: 'mock-user', password: 'mock-password' }
const env = { ...process.env, TEMP: path.join(home, 'uta-data', 'tmp'), TMP: path.join(home, 'uta-data', 'tmp') }
delete env.ELECTRON_RUN_AS_NODE
await fs.mkdir(env.TEMP, { recursive: true })

async function launch() {
  client = await electron.launch({ executablePath: path.join(home, 'UTA.exe'), env, timeout: 90000 })
  page = await client.firstWindow({ timeout: 90000 })
  page.on('pageerror', error => failures.push(error.message))
  await page.waitForSelector('.desktop-shell', { timeout: 60000 })
  // Inject transport only inside this isolated packaged process. Production
  // HTTPS validation and native DPAPI are unchanged; no public server is used.
  await client.evaluate(async (_electron, { nativeFile, origin }) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const { DesktopWebDav } = require(nativeFile), http = require('node:http')
    const response = DesktopWebDav.prototype.response
    DesktopWebDav.prototype.response = function (...args) {
      this.request = (url, options, callback) => http.request(origin + url.pathname, options, callback)
      return response.apply(this, args)
    }
  }, { nativeFile: path.join(home, 'versions', version, 'app', 'desktop', 'webDav.cjs'), origin })
}
async function stored() {
  return page.evaluate(async () => {
    const request = indexedDB.open('uta-local-song-library', 1)
    const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    return new Promise((resolve, reject) => {
      const tx = db.transaction('songs'), query = tx.objectStore('songs').getAll()
      tx.oncomplete = () => { db.close(); resolve(query.result.map(({ audioBlob, ...record }) => ({ ...record, size: audioBlob?.size || 0 }))) }
      tx.onabort = () => reject(tx.error)
    })
  })
}
async function seed() {
  await page.evaluate(async () => {
    await window.utaDesktop.webDav('restoreFinish')
    localStorage.removeItem('uta-cross-restore-pending-v1')
    const request = indexedDB.open('uta-local-song-library', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('songs', { keyPath: 'id' })
    const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    const bytes = new Uint8Array(16044), view = new DataView(bytes.buffer)
    const ascii = (offset, value) => [...value].forEach((char, index) => { bytes[offset + index] = char.charCodeAt(0) })
    ascii(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); ascii(8, 'WAVEfmt '); view.setUint32(16, 16, true)
    view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 16000, true)
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); ascii(36, 'data'); view.setUint32(40, bytes.length - 44, true)
    const blob = new Blob([bytes], { type: 'audio/wav' })
    const lines = [{ id: 10, start: 0.1, text: '空へ歌う', translation: '向天空歌唱' }, { id: 40, start: 0.5, text: '風と歩く', translation: '' }]
    await new Promise((resolve, reject) => {
      const tx = db.transaction('songs', 'readwrite'), store = tx.objectStore('songs'); store.clear()
      for (const id of ['local-first', 'local-second']) store.put({ id, title: id === 'local-first' ? '原创电脑曲一' : '原创电脑曲二', artist: 'UTA',
        createdAt: 1, audioName: id + '.wav', audioBlob: id==='local-first'?blob:new Blob([bytes,new Uint8Array(2)],{type:'audio/wav'}), lyricsOnly: false, artworkChoice: 'default', isLocal: true, lines })
      store.put({ id: 'local-untimed', title: '原创电脑纯歌词', artist: '', createdAt: 2, audioBlob: null, lyricsOnly: true, isLocal: true,
        artworkChoice: 'default', lines: [{ id: 100, start: null, text: '今天练习唱歌', translation: '' }] })
      tx.oncomplete = () => { db.close(); resolve() }; tx.onabort = () => reject(tx.error)
    })
    const progress = { lyricSnapshots:{'local-first':{lines:lines.map(({id,text})=>({id,text}))}}, learnedBySong: { 'local-first': [40] }, reviewItems: [{ songId: 'local-first', lineId: 10 }],
      favoriteSongIds: ['local-first'], corrections: { 'local-first:10:0': '' }, meaningOverrides: {}, playbackRate: 0.75,
      desktopTheme: 'crimson-blade', desktopFont: 'system', lyricFontSize: 26, readingStyle: 'both',
      songSettings: { 'local-first': { readingStyle: 'both', showTranslation: false, romajiPosition: 'above' } } }
    localStorage.setItem('uta-pronunciation-progress-v2', JSON.stringify(progress))
    localStorage.setItem('uta-auto-annotations-v5', JSON.stringify({ 'local-first': [{ id: 10, text: '空へ歌う', tokens: [
      { index: 0, surface: '空', reading: 'そら' }, { index: 1, surface: 'へ', reading: 'へ' }, { index: 2, surface: '歌う', reading: 'うたう' }] }] }))
    localStorage.setItem('uta-ai-reviews-v1', '{}'); localStorage.setItem('uta-sentence-explanations-v1', '{}')
    localStorage.setItem('uta-artwork-overrides-v1', '{}')
    localStorage.setItem('uta-ai-provider-v1', JSON.stringify({ name: '测试AI', protocol: 'openai-compatible', base_url: 'https://example.com/v1', model: 'original', rememberKey: true, useServerDefault: false }))
    await window.utaDesktop.saveCredential('synthetic-old-key')
  })
  await page.reload(); await page.waitForSelector('.desktop-shell')
  await page.waitForFunction(() => document.querySelectorAll('.desktop-quick-open').length > 0 || document.body.innerText.includes('原创电脑'))
}
async function openPanel() {
  if (!await page.getByRole('dialog', { name: '设置', exact: true }).count()) await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '数据管理', exact: true }).click()
  await page.getByRole('group', { name: '数据管理分类' }).getByRole('button', { name: '云同步', exact: true }).click()
  await page.getByRole('button', { name: '保存配置', exact: true }).waitFor()
  await page.waitForFunction(() => !document.querySelector('.cross-platform-config')?.disabled)
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const snapshots=()=>[...files.keys()].filter(x=>x.endsWith('.uta-backup'))
async function waitFor(ok) {
  for(let i=0;i<220;i++){if(await ok())return; await sleep(125)}
  throw Error('Timed out '+ok)
}
const click=async name=>page.getByRole('button',{name,exact:true}).click()
async function profile(n) {
  await page.evaluate(n=>{
    localStorage.setItem('uta-local-profile-v1',JSON.stringify({nickname:'Test'+n}))
    window.dispatchEvent(new Event('uta:profile-changed'))
  },n)
}
try {
  // Only launch this suite with a dedicated test data directory.
  assert.match(path.basename(home),/^(win-s1-qa|qa-sync4-[a-z0-9-]+)$/)
  const fixtureSettings=path.join(home,'uta-data','webdav-settings.json')
  await fs.rename(fixtureSettings,fixtureSettings+'.previous-'+Date.now()).catch(e=>{if(e.code!=='ENOENT')throw e})
  await launch()
  page.setDefaultTimeout(7000)
  await page.evaluate(async()=>{await window.utaDesktop.webDav('clear');localStorage.clear()})
  await seed()
  await openPanel()
  await page.getByLabel('设置分类').getByRole('button',{name:'帮助',exact:true}).click()
  const help=await page.locator('.desktop-help-settings').innerText()
  assert.doesNotMatch(help,/合并学习记录|需要合并已有歌曲/)
  assert.match(help,/只添加新歌.*保留本机已有歌曲和学习记录/)
  assert.match(help,/历史备份.*下载并预览.*整份覆盖恢复.*单独确认/)
  await openPanel()
  console.log('PASS help and sync instructions')
  await page.locator('[name=cross-webdav-url]').fill(config.url)
  await page.locator('[name=cross-webdav-username]').fill(config.username)
  await page.locator('[name=cross-webdav-password]').fill(config.password)
  const selector=page.locator('.cross-platform-config select')
  assert.equal(await selector.inputValue(),'manual')
  if(!process.env.S3_ONLY){
  await selector.selectOption('realtime')
  await page.evaluate(()=>window.confirm=()=>true)
  await click('保存配置')
  await page.getByText('连接配置已保存。',{exact:true}).waitFor()
  await sleep(500)
  console.log('PASS configure')
  await client.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0];if(win.isMinimized())win.restore();win.show()})
  console.log('initial visibility',await page.evaluate(()=>[document.hidden,navigator.onLine]))
  const start=Date.now()
  await profile(1)
  await waitFor(()=>gateStarted)
  assert.ok(Date.now()-start>=14500)
  for(let n=2;n<=4;n++) await profile(n)
  release()
  await waitFor(()=>snapshots().length>=2)
  await sleep(1200)
  assert.equal(snapshots().length,2)
  const bytes=files.get(snapshots()[1])
  const result=await inspectCloudBackup(new Blob([bytes]))
  assert.equal(result.extras.profile.nickname,'Test4')
  assert.ok(!result.extras.ai?.api_key)
  assert.ok(!bytes.includes(config.password))
  if(!result.extras.syncV2) await fs.writeFile('work/windows-s1-synthetic.uta-backup',bytes)
  console.log('PASS 15 seconds / queued edits / reverse sample')
  await click('立即同步')
  await page.getByText('内容无变化',{exact:true}).first().waitFor()
  assert.equal(snapshots().length,2)
  await client.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].hide())
  await sleep(600)
  assert.equal(await client.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false)
  await profile(5)
  await sleep(15900)
  assert.equal(snapshots().length,2)
  await client.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show())
  await waitFor(()=>snapshots().length===3)
  console.log('PASS hidden / resume / no duplicate')
  const sample={...result.extras.catalog.songs.find(s=>s.lyricsOnly),id:'local-phone-extra',title:'Test Remote'}
  const remote=createCloudBackup(createLearningBackup([],{progress:{learnedBySong:{},favoriteSongIds:[],reviewItems:[],corrections:{},meaningOverrides:{}},annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}}),{version:3,profile:{nickname:'Test'},chats:[],catalog:{version:2,songs:[sample]}})
  files.set('UTA-phone.uta-backup',Buffer.from(await remote.arrayBuffer()))
  await click('查看变更')
  await page.locator('.cross-platform-preview').waitFor()
  assert.equal(await page.locator('.cross-platform-full-restore').count(),0)
  assert.equal(await page.getByText('合并学习记录',{exact:true}).count(),0)
  await click('关闭跨端快照预览')
  await click('立即同步')
  await page.locator('.cross-platform-preview').waitFor()
  await click('只添加新歌，保留本机记录')
  await waitFor(async()=> (await stored()).some(x=>x.id==='local-phone-extra'))
  assert.equal(snapshots().length,4)
  console.log('PASS review/cancel/import')
  files.set('UTA-bad.uta-backup',Buffer.from('bad'))
  await click('立即同步')
  await page.locator('.cross-platform-panel [role=alert]').first().waitFor()
  assert.equal(snapshots().length,5)
  assert.deepEqual(failures,[])
  console.log('PASS bad file')
  files.delete('UTA-bad.uta-backup')
  await selector.selectOption('scheduled')
  await page.locator('.cross-platform-config > label input[type=number]').fill('0')
  await page.getByLabel('启动时立即检查').check()
  await click('保存配置')
  await sleep(500)
  const count=requests.length
  await page.reload()
  await page.waitForSelector('.desktop-shell')
  await sleep(1200)
  assert.equal(requests.length,count)
  // Simulate an older checkpoint without identityChecked. Respect startup opt-out.
  await page.evaluate(async c=>{
    const slot=Object.keys(localStorage).find(k=>k.startsWith('uta-win-sync:'))
    const prior=JSON.parse(localStorage.getItem(slot))
    prior.pending={key:JSON.stringify(['UTA-missing.uta-backup','',0]),revision:prior.revision,count:1,similar:0}
    prior.last=Date.now()
    localStorage.setItem(slot,JSON.stringify(prior))
    await window.utaDesktop.webDav('save',{...c,mode:'scheduled',auto:true,startup:false,syncSeconds:86400})
  },config)
  await page.reload()
  await page.waitForSelector('.desktop-shell')
  await sleep(1100)
  assert.equal(requests.length,count)
  await page.evaluate(async c=>{await window.utaDesktop.webDav('save',{...c,mode:'scheduled',auto:true,startup:true,syncSeconds:86400})},config)
  await page.reload()
  await waitFor(()=>snapshots().length===5)
  await page.waitForFunction(()=>!JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith('uta-win-sync:')))).pending)
  console.log('PASS paused / startup opt-out / old pending recheck')
  assert.equal(result.extras.syncV2.version,1)
  await page.evaluate(async c=>{
    window.confirm=()=>true
    await window.utaDesktop.webDav('save',{...c,mode:'manual',auto:false})
    window.dispatchEvent(new Event('uta:desktop-webdav-settings'))
  },config)
  await openPanel()
  const original=result.extras.catalog.songs.find(x=>x.id==='local-first')
  const alias={...original,id:'local-alias',lines:original.lines.map((x,i)=>({...x,id:i}))}
  const state={progress:{learnedBySong:{'local-alias':[0]},favoriteSongIds:[],reviewItems:[],corrections:{},meaningOverrides:{}},annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}}
  const syncV2={version:1,lines:[{song:'local-alias',line:0,text:alias.lines[0].text,rev:1}],words:[{word:{surface:'空',reading:'そら',dictionary_form:'空',meaning:'天空',language:'ja'},rev:1}],lists:[{id:'pl-demo',name:'练习',createdAt:1,rev:1,members:[{id:alias.id,rev:1}]}]}
  const incoming=createCloudBackup(createLearningBackup([],state),{version:3,profile:{nickname:'Test'},chats:[],catalog:{version:2,songs:[alias]},syncV2})
  files.set('UTA-alias.uta-backup',Buffer.from(await incoming.arrayBuffer()))
  await click('刷新列表')
  await page.locator('.cross-platform-snapshots li').filter({hasText:'UTA-alias'}).getByRole('button').click()
  await page.locator('.cross-platform-preview').waitFor()
  assert.equal(await page.getByText('合并学习记录',{exact:true}).count(),0)
  assert.ok(await page.getByRole('button',{name:'只添加新歌，保留本机记录'}).isDisabled())
  const learned=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('uta-pronunciation-progress-v2')).learnedBySong['local-first'].sort())
  assert.deepEqual(await learned(),[40])
  assert.equal(await page.evaluate(()=>localStorage.getItem('uta-mastered-words-v1')),null)
  assert.equal((await stored()).length,4)
  await click('关闭跨端快照预览')
  console.log('PASS S2 alias / preview only / local learning unchanged')
  const inspectChanges=async()=>{
    await click('查看变更')
    await page.waitForFunction(()=>document.querySelector('.cross-platform-config')?.disabled===false)
  }
  const pending=()=>page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith('uta-win-sync:')))).pending)
  const song={...original,id:'local-lyrics-alias',audio:null,lyricsOnly:true,artist:'ｕＴＡ'}
  const blank={...state,progress:{...state.progress,learnedBySong:{}}}
  const compactName='UTA4-2026-12-25T00-00-00-000Z-a'+'f'.repeat(32)+'-1234abcd.uta-backup'
  async function phone(songs){
    const packed=await packCompact({state:blank,extras:{profile:{nickname:'Test'},chats:[]}},songs)
    for(const [name,blob] of packed.assets)setFile(name,Buffer.from(await blob.arrayBuffer()))
    setFile(compactName,Buffer.from(await packed.file.arrayBuffer()))
  }
  const puts=()=>requests.filter(r=>r.method==='PUT').length
  const previousPuts=puts()
  await phone([song])
  await inspectChanges()
  assert.equal(await pending(),undefined)
  assert.equal(await page.locator('.cross-platform-preview').count(),0)
  await phone([{...song,lines:song.lines.toReversed()}])
  await inspectChanges()
  await page.locator('.cross-platform-preview').waitFor()
  assert.equal((await pending()).similar,1)
  assert.ok(await page.getByRole('button',{name:'只添加新歌，保留本机记录'}).isDisabled())
  await click('关闭跨端快照预览')
  assert.equal((await pending()).identityChecked,true)
  await phone([song,{...sample,id:'local-phone-new',title:'Mixed New'}])
  await inspectChanges()
  await page.locator('.cross-platform-preview').waitFor()
  assert.equal((await pending()).count,1)
  assert.equal((await pending()).similar,0)
  await click('只添加新歌，保留本机记录')
  await waitFor(async()=> (await stored()).length===5)
  await inspectChanges()
  assert.equal(await pending(),undefined)
  assert.deepEqual(await learned(),[40])
  assert.equal(puts(),previousPuts)
  assert.ok(!(await stored()).some(s=>s.id===song.id))
  console.log('PASS v3 audio alias / v4 lyrics alias / conflict cancel / one new song / repeat')
  files.delete(compactName)

  const before=snapshots().length
  await page.evaluate(()=>window.confirm=()=>false)
  await click('单独上传')
  assert.equal(snapshots().length,before)
  await page.evaluate(()=>window.confirm=()=>true)
  await selector.selectOption('realtime')
  await page.getByLabel('启动时立即检查').uncheck()
  await click('保存配置')
  await page.getByText('连接配置已保存。',{exact:true}).waitFor()
  await sleep(300)
  await page.context().setOffline(true)
  await profile(6)
  await sleep(15600)
  assert.equal(snapshots().length,before)
  await page.context().setOffline(false)
  await waitFor(()=>snapshots().length===before+1)
  assert.deepEqual(failures,[])
  console.log('PASS cancel upload / offline / reconnect')
  }else{
    release()
    await page.evaluate(()=>window.confirm=()=>true)
    await click('保存配置')
    await page.getByText('连接配置已保存。',{exact:true}).waitFor()
  }
  await historyChecks()
} catch(e) {
  console.log(e.message,failures,requests.slice(-6),await page?.evaluate(()=>[document.hidden,navigator.onLine]).catch(()=>null),await client?.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().map(w=>[w.isVisible(),w.isMinimized()])).catch(()=>null))
  console.log(await page?.locator('.cross-platform-panel').innerText({timeout:1000}).catch(()=>'')); process.exitCode=1
} finally {
  release()
  if(client){
    await client.evaluate(({app})=>setTimeout(()=>app.exit(0),20) && true).catch(()=>{})
    await client.close().catch(()=>{})
  }
  mock.close()
}

async function historyChecks(){
  await page.evaluate(()=>window.confirm=()=>true)
  const idle=()=>page.waitForFunction(()=>document.querySelector('.cross-platform-config')?.disabled===false)
  await idle()
  await page.locator('.cross-platform-config select').selectOption('manual')
  await page.locator('.sync-retention summary').click()
  await page.locator('.sync-retention input[type=number]').fill('2')
  await click('保存配置')
  await idle()
  const sync=async()=>{await click('立即同步');await idle()}
  const manual=async()=>{await click('单独上传');await idle()}
  const failed=async()=>{await page.locator('.cross-platform-panel [role=alert]').first().waitFor()}
  const receipt=name=>page.evaluate(name=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith('uta-cloud-receipts-v1:'))))[name],name)
  await profile(7)
  dropPut=true
  await sync()
  await failed()
  const lost=snapshots().at(-1)
  assert.match(lost,/^UTA-.*-w[a-f0-9]{32}-[a-f0-9]{8}\.uta-backup$/)
  const count=snapshots().length
  assert.equal((await receipt(lost)).verified,false)
  await client.evaluate(({app})=>{setTimeout(()=>app.exit(0),80)})
  await client.waitForEvent('close',{timeout:9000})
  client=null
  await launch()
  page.setDefaultTimeout(9000)
  await openPanel()
  await page.evaluate(()=>window.confirm=()=>true)
  assert.equal((await receipt(lost)).verified,false)
  await sync()
  assert.equal(snapshots().length,count)
  assert.equal((await receipt(lost)).etag,stamp(lost))
  console.log('PASS lost PUT response / exit and relaunch / GET before retry')
  await page.locator('.sync-retention summary').click()
  await profile(8)
  corruptRead=true
  await sync()
  await failed()
  const bad=snapshots().at(-1)
  assert.equal((await receipt(bad)).verified,false)
  await sync()
  await failed()
  assert.ok((await receipt(bad)).quarantined)
  corruptRead=false
  await sync()
  await manual()
  await manual()
  await manual()
  await manual()
  assert.ok(files.has(bad))
  const sample=snapshots().at(-1)
  const out=files.get(sample)
  assert.equal((await receipt(sample)).verified,true)
  assert.ok(!out.includes('synthetic-old-key'))
  await fs.writeFile(path.join(home,'windows-s3-synthetic.uta-backup'),out)
  const other=sample.replace(/-w[a-f0-9]{32}-/,'-a'+'a'.repeat(32)+'-')
  setFile(other,out)
  const legacy='UTA-old.uta-backup'
  setFile(legacy,out)
  await click('刷新列表')
  await idle()
  const row=name=>page.locator('.cross-platform-snapshots li').filter({hasText:name})
  await row(lost).getByText('标记保留',{exact:true}).click()
  assert.equal((await receipt(lost)).pinned,true)
  assert.equal(requests.filter(x=>x.method==='DELETE').length,0)
  console.log('PASS corrupt read / quarantine / pin / cleanup off')
  async function clean(){
    const d=page.locator('.sync-history details')
    if(!await d.evaluate(x=>x.open))await d.locator('summary').click()
    await click('确认清理本机历史快照')
    await idle()
  }
  const total=snapshots().length
  race=true
  await clean()
  await failed()
  assert.equal(snapshots().length,total)
  assert.equal(requests.filter(x=>x.method==='DELETE').length,1)
  await clean()
  assert.ok(snapshots().length<total)
  const retained=()=>[lost,bad,other,legacy].every(k=>files.has(k))
  assert.ok(retained())
  await page.locator('.sync-retention input[type=checkbox]').check()
  await click('保存配置')
  await idle()
  const cleanCount=snapshots().length
  await manual()
  assert.equal(snapshots().length,cleanCount)
  assert.ok(retained())
  console.log('PASS 412 stop / manual & automatic cleanup / legacy, other devices retained')
  await page.locator('.sync-retention input[type=checkbox]').uncheck()
  await page.getByLabel('上传精简快照 v4').check()
  await click('保存配置')
  await idle()
  await sync()
  const compact=snapshots().at(-1)
  assert.match(compact,/^UTA4-/)
  assert.equal((await receipt(compact)).verified,true)
  const assets=()=>requests.filter(r=>r.method==='PUT'&&r.url.includes('_uta-')).length
  const uploaded=assets()
  await profile(11)
  await sync()
  assert.notEqual(snapshots().at(-1),compact)
  assert.equal(assets(),uploaded)
  await click('刷新列表')
  await idle()
  const attachment=[...files.keys()].filter(k=>k.startsWith('_uta-catalog-')).at(-1)
  const savedCatalog=files.get(attachment)
  files.set(attachment,Buffer.alloc(savedCatalog.length))
  await row(compact).getByText('下载并预览').click()
  await failed()
  await idle()
  assert.equal(await page.locator('.cross-platform-preview').count(),0)
  files.set(attachment,savedCatalog)
  await row(compact).getByText('下载并预览').click()
  await page.locator('.cross-platform-full-restore summary').waitFor()
  const originalCompact=files.get(compact)
  files.set(compact,files.get(snapshots().at(-1)))
  const beforeRestore=await stored()
  await page.locator('.cross-platform-full-restore summary').click()
  await click('确认恢复此快照')
  await failed()
  await idle()
  assert.deepEqual(await stored(),beforeRestore)
  assert.equal(await page.locator('.cross-platform-preview').count(),0)
  files.set(compact,originalCompact)
  console.log('PASS same-length catalog corruption / changed remote after preview')
  await page.getByLabel('上传精简快照 v4').uncheck()
  await click('保存配置')
  await idle()
  await sync()
  assert.match(snapshots().at(-1),/^UTA-/)
  console.log('PASS v4 upload / readback / reuse / preview / v3 switch')
  await click('刷新列表')
  await idle()
  const pick=page.locator('.sync-other')
  await pick.locator('summary').click()
  await pick.locator('select').selectOption('a'+'a'.repeat(32))
  const check=pick.locator('input[type=checkbox]')
  assert.equal(await check.count(),1)
  assert.equal(await check.isChecked(),false)
  await check.check()
  await pick.locator('select').selectOption('')
  await pick.locator('select').selectOption('a'+'a'.repeat(32))
  assert.equal(await check.isChecked(),false)
  await check.check()
  await page.evaluate(()=>{let i=0;window.confirm=()=>++i===1})
  await pick.getByRole('button').click()
  assert.ok(files.has(other))
  await page.evaluate(()=>window.confirm=()=>true)
  await check.check()
  selectedName=other
  const deletes=requests.filter(r=>r.method==='DELETE').length
  await pick.getByRole('button').click()
  await idle()
  assert.equal(requests.filter(r=>r.method==='DELETE').length,deletes+1)
  selectedName=null
  assert.ok(!files.has(other)&&files.has(legacy)&&files.has(sample))
  console.log('PASS separate device selection / switch clears / cancel / exact deletion')

  await client.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0]
    w.unmaximize();w.setSize(980,730);w.webContents.setZoomFactor(1.25)
  })
  for(const theme of DESKTOP_THEMES){
    await page.evaluate(({id,colors})=>{
      document.documentElement.dataset.utaTheme=id
      for(const [key,value] of Object.entries(colors))document.documentElement.style.setProperty('--desktop-'+key,value)
    },theme)
    const box=page.getByLabel('上传精简快照 v4')
    await box.focus()
    await page.keyboard.press('Space')
    assert.equal(await box.isChecked(),true)
    await page.keyboard.press('Space')
    assert.equal(await box.isChecked(),false)
    assert.ok(await page.locator('.cross-platform-config').evaluate(e=>e.scrollWidth<=e.clientWidth+2))
  }
  await client.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1))
  console.log('PASS themes / narrow window / zoom / keyboard')
  const original=await stored()
  const hash=()=>page.evaluate(async()=>{
    const db=await new Promise(resolve=>{const x=indexedDB.open('uta-local-song-library');x.onsuccess=()=>resolve(x.result)})
    const song=await new Promise(resolve=>{const x=db.transaction('songs').objectStore('songs').get('local-first');x.onsuccess=()=>resolve(x.result)})
    db.close()
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await song.audioBlob.arrayBuffer()))]
  })
  const audio=await hash()
  const restoreName='UTA4-2026-12-24T12-00-00-123Z-a'+'b'.repeat(32)+'-12345678.uta-backup'
  const empty=await packCompact({state:{progress:{learnedBySong:{},reviewItems:[],favoriteSongIds:[],corrections:{},meaningOverrides:{}},
    annotations:{},aiReviews:{},sentenceExplanations:{},artworkOverrides:{}},
    extras:{profile:{nickname:'Empty'},chats:[],ai:{base_url:'',model:''},studyStats:{version:1,totalMs:123,days:[]}}},[])
  setFile(restoreName,Buffer.from(await empty.file.arrayBuffer()))
  for(const [name,blob] of empty.assets)setFile(name,Buffer.from(await blob.arrayBuffer()))
  await click('刷新列表')
  await idle()
  await row(restoreName).getByText('下载并预览').click()
  await page.locator('.cross-platform-full-restore summary').click()
  await page.locator('[name=cross-ai-policy]').last().check()
  // Simulate a native disk-full error before the recovery point is durable.
  const snapshotFile=path.join(home,'versions',version,'app','desktop','restoreSnapshots.cjs')
  await client.evaluate((_,file)=>{
    const {RestoreSnapshotStore}=process.mainModule.require(file)
    const original=RestoreSnapshotStore.prototype.append
    RestoreSnapshotStore.prototype.append=async function(){
      RestoreSnapshotStore.prototype.append=original
      throw Object.assign(Error('ENOSPC test'),{code:'ENOSPC'})
    }
  },snapshotFile)
  await click('确认恢复此快照')
  await failed()
  assert.equal(await page.evaluate(()=>window.utaDesktop.webDav('recoveryStatus')),null)
  assert.deepEqual(await stored(),original)
  console.log('PASS native ENOSPC preflight / no mutation')
  const nativeFile=path.join(home,'versions',version,'app','desktop','webDav.cjs')
  await client.evaluate((_,file)=>{
    const {DesktopWebDav}=process.mainModule.require(file)
    DesktopWebDav.prototype.restoreFinish=()=>{globalThis.restorePaused=true;return new Promise(()=>{})}
  },nativeFile)
  await click('确认恢复此快照')
  await waitFor(()=>client.evaluate(()=>!!globalThis.restorePaused))
  assert.equal((await stored()).length,0)
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('uta-desktop-cloud-study-stats-v1')).totalMs),123)
  const point=JSON.parse(await fs.readFile(path.join(home,'uta-data','cross-platform-restore.json'),'utf8'))
  assert.ok(point.encryptedAi)
  assert.ok(!JSON.stringify(point).includes('synthetic-old-key'))
  await client.evaluate(({app})=>{setTimeout(()=>app.exit(0),50)})
  await client.waitForEvent('close',{timeout:9000})
  client=null
  await launch()
  await waitFor(async()=> (await stored()).length===original.length)
  assert.deepEqual(await hash(),audio)
  assert.equal(await page.evaluate(()=>localStorage.getItem('uta-desktop-cloud-study-stats-v1')),null)
  assert.equal(await page.evaluate(()=>window.utaDesktop.loadCredential()),'synthetic-old-key')
  assert.equal(await page.evaluate(()=>window.utaDesktop.webDav('recoveryStatus')),null)
  assert.deepEqual(failures,[])
  console.log('PASS interrupted full restore / relaunch / audio SHA-256 / DPAPI')
  await openPanel()
  await page.evaluate(()=>window.confirm=()=>true)
  await click('刷新列表')
  await idle()
  await row(restoreName).getByText('下载并预览').click()
  await page.locator('.cross-platform-full-restore summary').click()
  await click('确认恢复此快照')
  await waitFor(async()=> (await stored()).length===0)
  await waitFor(async()=>await page.evaluate(()=>!!localStorage.getItem('uta-desktop-cloud-study-stats-v1')))
  await waitFor(async()=>await page.evaluate(async()=>!(await window.utaDesktop.webDav('recoveryStatus'))))
  console.log('PASS v4 full restore and study statistics')
}
