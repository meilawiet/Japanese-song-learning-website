import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { _electron as electron } from 'playwright'
import { createLearningBackup } from '../src/lib/learningBackup.js'
import { createCloudBackup, inspectCloudBackup } from '../src/lib/cloudBackup.js'

const root = process.cwd(), home = process.env.UTA_DESKTOP_TEST_SOURCE ? path.resolve(process.env.UTA_DESKTOP_TEST_SOURCE) : path.join(root, 'work', 'cross-platform-candidate-20261027')
assert.equal(path.dirname(home), path.join(root, 'work'))
const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version
const sample = path.join(root, 'work', 'cross-platform-audit-20261019', 'UTA-跨端数据协议-2026-10-19', 'examples')
const evidence = path.join(root, 'work', 'verification')
await fs.mkdir(evidence, { recursive: true })
const names = await fs.readdir(sample)
const sampleName = names.find(name => name.endsWith('.uta-backup'))
const sampleBytes = await fs.readFile(path.join(sample, sampleName))
const header = JSON.parse(await fs.readFile(path.join(sample, 'cloud-header.json'), 'utf8'))
const audioName = header.catalog.songs[0].audio.name
const audioBytes = await fs.readFile(path.join(sample, audioName))
const files = new Map([[sampleName, sampleBytes], [audioName, audioBytes]])
const requests = [], failures = [], passed = []
let client, page, corruptAudio = false, missingAudio = null, audioGate = null, failAutoSnapshot = false
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
function xmlEntry(name, body) {
  return `<d:response><d:href>/uta/${name}</d:href><d:propstat><d:prop><d:getcontentlength>${body.length}</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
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
    if (failAutoSnapshot && /-songs-[a-f0-9]{8}\.uta-backup$/.test(name)) { request.resume(); response.writeHead(503); response.end(); return }
    if (files.has(name)) { response.writeHead(412); response.end(); return }
    assert.equal(request.headers['if-none-match'], '*')
    const chunks = []; for await (const chunk of request) chunks.push(chunk)
    files.set(name, Buffer.concat(chunks)); response.writeHead(201); response.end()
  } else if (request.method === 'GET') {
    if (audioGate?.name === name) {
      const gate = audioGate
      gate.started.resolve()
      await gate.resume.promise
      if (response.destroyed) return
    }
    if (missingAudio === name || !files.has(name)) { response.writeHead(404); response.end(); return }
    const body = Buffer.from(files.get(name))
    if (corruptAudio && name === audioName) body[body.length - 1] ^= 1
    response.writeHead(200, { 'content-length': body.length }); response.end(body)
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
        createdAt: 1, audioName: id + '.wav', audioBlob: blob, lyricsOnly: false, artworkChoice: 'default', isLocal: true, lines })
      store.put({ id: 'local-untimed', title: '原创电脑纯歌词', artist: '', createdAt: 2, audioBlob: null, lyricsOnly: true, isLocal: true,
        artworkChoice: 'default', lines: [{ id: 100, start: null, text: '今天练习唱歌', translation: '' }] })
      tx.oncomplete = () => { db.close(); resolve() }; tx.onabort = () => reject(tx.error)
    })
    const progress = { learnedBySong: { 'local-first': [40] }, reviewItems: [{ songId: 'local-first', lineId: 10 }],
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
  await page.getByRole('group', { name: '数据管理分类' }).getByRole('button', { name: '跨端互通', exact: true }).click()
  await page.getByRole('button', { name: '保存配置', exact: true }).waitFor()
  await page.waitForFunction(() => !document.querySelector('.cross-platform-config')?.disabled)
}
async function waitMessage(text) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: 30000 })
  await page.waitForFunction(() => !document.querySelector('.cross-platform-config')?.disabled)
}
async function upload() {
  await page.getByRole('button', { name: '上传本机快照', exact: true }).click()
  await waitMessage('快照已上传：')
}
async function preview(name) {
  await page.getByRole('button', { name: '刷新列表', exact: true }).click()
  await waitMessage('云端快照列表已更新')
  const row = page.locator('.cross-platform-snapshots li').filter({ hasText: name })
  await row.getByRole('button', { name: '下载并预览', exact: true }).click()
  await page.getByRole('region', { name: '跨端快照预览', exact: true }).waitFor({ timeout: 30000 })
  await page.waitForFunction(() => !document.querySelector('.cross-platform-config')?.disabled)
}
async function confirmRestore() {
  const advance = page.locator('.cross-platform-full-restore')
  if (await advance.getAttribute('open') === null) await advance.getByText('整份覆盖恢复', { exact: true }).click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '确认恢复此快照', exact: true }).click()
}
try {
  await launch(); await seed(); await openPanel()
  await page.locator('[name="cross-webdav-url"]').fill(config.url)
  await page.locator('[name="cross-webdav-username"]').fill(config.username)
  await page.locator('[name="cross-webdav-password"]').fill(config.password)
  await page.getByRole('button', { name: '保存配置', exact: true }).click(); await waitMessage('连接配置已保存')
  const settingsText = await fs.readFile(path.join(home, 'uta-data', 'webdav-settings.json'), 'utf8')
  assert.ok(!settingsText.includes(config.password))
  const secret = await fs.readFile(path.join(home, 'uta-data', 'webdav-credential.bin'))
  assert.ok(!secret.includes(Buffer.from(config.password)))
  await page.getByRole('button', { name: '测试连接', exact: true }).click(); await waitMessage('连接成功')
  passed.push('实际EXE设置连接、列表与独立Windows加密凭据')

  await upload()
  const published = [...files.keys()].filter(name => name.endsWith('.uta-backup') && name !== sampleName)
  assert.equal(published.length, 1)
  const raw = files.get(published[0]), outerLength = raw.readUInt32LE(17)
  const outer = JSON.parse(raw.subarray(21, 21 + outerLength).toString('utf8'))
  const coreStart = 21 + outerLength, coreLength = raw.readUInt32LE(coreStart + 20)
  const core = JSON.parse(raw.subarray(coreStart + 24, coreStart + 24 + coreLength).toString('utf8'))
  assert.equal(outer.version, 3); assert.equal(outer.catalog.version, 2); assert.equal(core.version, 1); assert.deepEqual(core.songs, [])
  assert.equal(outer.catalog.songs.length, 3)
  assert.equal(core.progress.corrections['local-first:10:0'], '')
  assert.equal(core.progress.songSettings['local-first'].romajiPosition, 'above')
  assert.ok(!Object.hasOwn(core.progress, 'desktopTheme')); assert.ok(!Object.hasOwn(outer.ai, 'api_key'))
  assert.ok(!raw.includes(Buffer.from(config.password)))
  const nativeAudio = [...files].filter(([name]) => name.startsWith('_uta-audio-') && name !== audioName)
  assert.equal(nativeAudio.length, 1); assert.equal(nativeAudio[0][0], `_uta-audio-${sha(nativeAudio[0][1])}.bin`)
  passed.push('Windows生成v3/目录v2/空核心v1，重复音频仅上传一次，手工空读音与设置保留，密钥默认排除')

  const audioPuts = () => requests.filter(item => item.method === 'PUT' && item.url.includes('_uta-audio-')).length
  const before = audioPuts()
  await upload()
  assert.equal(audioPuts(), before)
  passed.push('第二次上传不重复传音频，创建独立历史快照')
  await page.screenshot({ path: path.join(evidence, 'cross-platform-settings-20261027.png'), fullPage: true })

  const remoteSame = { ...structuredClone(outer.catalog.songs.find(song => song.id === 'local-first')), title: '云端旧歌名' }
  const newId = 'local-new:version', sharedAudioId = 'local-new'
  const newSong = { ...remoteSame, id: newId, title: '跨端原创曲', catalogExtension: { take: 'original' } }
  const anotherSong = { ...newSong, id: sharedAudioId, createdAt: 20 }
  const coreInspection = await inspectCloudBackup(new Blob([raw]))
  const localLine = newSong.lines[0]
  const remoteState = {
    progress: {
      learnedBySong: { 'local-first': [], [newId]: [localLine.id] },
      corrections: { 'local-first:10:0': 'こ', [newId + ':10:0']: '' },
      reviewItems: [{ songId: newId, lineId: localLine.id }, { songId: newId, lineId: localLine.id }],
      favoriteSongIds: [newId, newId], meaningOverrides: { cloud: '不得导入' }, readingStyle: 'romaji',
      songSettings: { [newId]: { language: 'ja', romajiPosition: 'above', displayExtension: 'keep' } },
      lyricSnapshots: { [newId]: { extension: 'keep', lines: newSong.lines.map(({ id, text }) => ({ id, text, protected: true })) } },
      lyricEditsBySong: { [newId]: { [localLine.id]: { text: localLine.text, translation: localLine.translation } } },
    },
    annotations: { [newId]: [{ id: localLine.id, text: localLine.text, tokens: [
      { index: 0, surface: localLine.text, reading: 'そらへうたう', segmentation_user_changed: true, manual_reading_mode: 'literal' },
    ] }] },
    aiReviews: { [newId]: { suggestions: [], importedHistory: true } },
    sentenceExplanations: { [newId]: { [localLine.id]: { text: localLine.text, explanation: { meaning: '原创说明', grammar: [], vocabulary: [] } } } },
    artworkOverrides: {},
  }
  async function writeImportFixture(name, songs, state = remoteState) {
    const { coreSize, avatarSize, avatarType, ...extras } = coreInspection.extras
    extras.catalog = { version: 2, songs }
    extras.profile.nickname = '云端个人资料'
    const snapshot = createCloudBackup(createLearningBackup([], state), extras)
    files.set(name, Buffer.from(await snapshot.arrayBuffer()))
  }
  const additiveName = 'UTA-2026-12-01T01-00-00-000Z-additive.uta-backup'
  await writeImportFixture(additiveName, [remoteSame, newSong, anotherSong])
  const addButton = page.getByRole('button', { name: '只添加新歌，保留本机记录', exact: true })
  const beforeAdd = await stored()
  const localStateBeforeAdd = await page.evaluate(() => JSON.parse(localStorage.getItem('uta-pronunciation-progress-v2')))
  const differentDeviceSettings = () => page.evaluate(async () => ({
    profile: localStorage.getItem('uta-local-profile-v1'),
    ai: localStorage.getItem('uta-ai-provider-v1'),
    credential: await window.utaDesktop.loadCredential(),
  }))
  const settingsBeforeAdd = await differentDeviceSettings()
  await preview(additiveName)
  const addPreview = page.getByRole('region', { name:'跨端快照预览' })
  assert.match(await addPreview.locator('dl').innerText(), /可添加新歌\s+2 首/u)
  assert.match(await addPreview.locator('dl').innerText(), /已有歌曲将跳过\s+1 首/u)
  assert.equal(await addPreview.locator('.cross-platform-full-restore').getAttribute('open'), null)
  await addButton.click()
  await waitMessage('已添加 2 首新歌')
  const imported = await stored()
  assert.deepEqual(imported.filter(song => beforeAdd.some(local => local.id === song.id)), beforeAdd)
  assert.equal(imported.find(song => song.id === newId).catalogExtension.take, 'original')
  assert.equal(imported.find(song => song.id === newId).cloudPending, true)
  assert.equal(imported.find(song => song.id === newId).cloudAudio.sha256, imported.find(song => song.id === sharedAudioId).cloudAudio.sha256)
  const merged = await page.evaluate(() => ({
    progress: JSON.parse(localStorage.getItem('uta-pronunciation-progress-v2')),
    annotations: JSON.parse(localStorage.getItem('uta-auto-annotations-v5')),
    reviews: JSON.parse(localStorage.getItem('uta-ai-reviews-v1')),
    explanations: JSON.parse(localStorage.getItem('uta-sentence-explanations-v1')),
  }))
  assert.deepEqual(merged.progress.learnedBySong['local-first'], localStateBeforeAdd.learnedBySong['local-first'])
  assert.equal(merged.progress.corrections['local-first:10:0'], '')
  assert.equal(merged.progress.corrections[newId + ':10:0'], '')
  assert.equal(Object.hasOwn(merged.progress.corrections, sharedAudioId + ':10:0'), false)
  assert.equal(merged.progress.songSettings[newId].displayExtension, 'keep')
  assert.equal(merged.progress.lyricSnapshots[newId].lines[0].protected, true)
  assert.equal(merged.progress.lyricSnapshots[newId].extension, 'keep')
  assert.equal(merged.progress.reviewItems.filter(item => item.songId === newId).length, 1)
  assert.equal(merged.progress.favoriteSongIds.filter(id => id === newId).length, 1)
  assert.deepEqual(merged.progress.meaningOverrides, localStateBeforeAdd.meaningOverrides)
  assert.equal(merged.annotations[newId][0].tokens[0].segmentation_user_changed, true)
  assert.equal(merged.reviews[newId].importedHistory, true)
  assert.equal(merged.explanations[newId][localLine.id].explanation.meaning, '原创说明')
  assert.deepEqual(await differentDeviceSettings(), settingsBeforeAdd)
  await preview(additiveName)
  assert.equal(await addButton.isDisabled(), true)
  assert.match(await addPreview.locator('dl').innerText(), /可添加新歌\s+0 首/u)
  assert.deepEqual(await stored(), imported)
  passed.push('仅新增路径保留既有及本机独有歌曲和资料，按ID区分同名/同音频，保留空读音、词界与扩展，重复预览无变化')

  const failureId = 'local-rollback-new'
  const failureName = 'UTA-2026-12-01T02-00-00-000Z-rollback.uta-backup'
  const failureState = structuredClone(remoteState)
  for (const map of [failureState.progress.learnedBySong, failureState.annotations]) map[failureId] = map[newId]
  await writeImportFixture(failureName, [{ ...newSong, id: failureId }], failureState)
  await preview(failureName)
  const originalAnnotations = await page.evaluate(() => {
    const key = 'uta-auto-annotations-v5', before = localStorage.getItem(key)
    localStorage.setItem(key, '{invalid')
    return before
  })
  await addButton.click()
  await waitMessage('本机学习资料无法读取')
  assert.deepEqual(await stored(), imported)
  assert.equal(await page.evaluate(() => localStorage.getItem('uta-auto-annotations-v5')), '{invalid')
  await page.evaluate(value => localStorage.setItem('uta-auto-annotations-v5', value), originalAnnotations)

  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'rollback') {
        IDBObjectStore.prototype.add = original
        throw new DOMException('synthetic journal quota failure', 'QuotaExceededError')
      }
      return original.apply(this, args)
    }
  })
  await addButton.click()
  await waitMessage('无法保存导入恢复记录')
  assert.deepEqual(await stored(), imported)
  passed.push('本机学习记录损坏或恢复记录无法写入时，停止导入并保留原资料')

  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'uta-auto-annotations-v5' && value.includes('local-rollback-new')) {
        Storage.prototype.setItem = original
        throw new DOMException('synthetic quota failure', 'QuotaExceededError')
      }
      return original.call(this, key, value)
    }
  })
  await addButton.click()
  await waitMessage('本机存储空间不足')
  assert.deepEqual(await stored(), imported)
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('uta-pronunciation-progress-v2')).learnedBySong['local-rollback-new']), undefined)
  passed.push('模拟写入学习资料时存储空间不足，撤回新增歌曲和已写资料')

  // Simulate the persisted state after an interruption between writes.
  await page.evaluate(async () => {
    const open = (name) => new Promise((resolve, reject) => {
      const request = indexedDB.open(name)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const persist = async (db, storeName, write) => {
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          write(tx.objectStore(storeName))
          tx.oncomplete = resolve
          tx.onabort = () => reject(tx.error)
        })
      } finally { db.close() }
    }
    const id = 'local-interrupted', importId = 'test-interrupted'
    const key = 'uta-pronunciation-progress-v2', before = localStorage.getItem(key)
    const state = JSON.parse(before)
    state.learnedBySong[id] = [9]
    const after = JSON.stringify(state)
    await persist(await open('uta-desktop-song-import'), 'rollback', store => store.add({ id: importId,
      ids: [id, 'local-first'], changes: [{ key, before, after }] }, 'pending'))
    await persist(await open('uta-local-song-library'), 'songs', store => store.add(
      { id, title: '中断测试', artist: '', desktopCloudImportId: importId, lines: [{ id: 9, text: '中断测试' }] }))
    localStorage.setItem(key, after)
  })
  await page.reload()
  await page.locator('.desktop-shell').waitFor()
  assert.deepEqual(await stored(), imported)
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('uta-pronunciation-progress-v2')).learnedBySong['local-interrupted']), undefined)
  await openPanel()
  passed.push('启动先撤销中断的跨端新增，保护同名ID下不属于该操作的原歌曲')

  const checkAudioProgress = () => page.evaluate(() => JSON.parse(localStorage.getItem('uta-pronunciation-progress-v2')))
  const progressBeforeAudio = await checkAudioProgress()
  const downloadNew = page.getByRole('region', { name: '待下载音频', exact: true }).locator('li')
    .filter({ hasText: newSong.title }).first().getByRole('button', { name: '下载音频', exact: true })
  missingAudio = newSong.audio.name
  await downloadNew.click()
  await waitMessage('404')
  missingAudio = null
  assert.equal((await stored()).find(song => song.id === sharedAudioId).cloudPending, true)
  const startPausedDownload = async () => {
    const started = Promise.withResolvers(), resume = Promise.withResolvers()
    audioGate = { name: newSong.audio.name, started, resume }
    await downloadNew.click()
    await started.promise
    return () => { audioGate = null; resume.resolve() }
  }
  const resumeCancelled = await startPausedDownload()
  try {
    await page.locator('.cross-platform-progress').getByRole('button', { name: '取消', exact: true }).click()
    await waitMessage('操作已取消')
  } finally { resumeCancelled() }
  assert.equal((await stored()).find(song => song.id === sharedAudioId).cloudPending, true)

  async function changePendingTrack(songId, hash, title) {
    await page.evaluate(({ songId, hash, title }) => new Promise((resolve, reject) => {
      const open = indexedDB.open('uta-local-song-library')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction('songs', 'readwrite'), store = tx.objectStore('songs'), request = store.get(songId)
        request.onsuccess = () => {
          const record = request.result
          store.put({ ...record, title, cloudAudio: { ...record.cloudAudio, sha256: hash, name: '_uta-audio-' + hash + '.bin' } })
        }
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onabort = () => { db.close(); reject(tx.error) }
      }
    }), { songId, hash, title })
  }
  const resumeChanged = await startPausedDownload()
  try {
    await changePendingTrack(sharedAudioId, 'b'.repeat(64), newSong.title)
  } finally { resumeChanged() }
  await waitMessage('歌曲已变化或音频已下载')
  assert.equal((await stored()).find(song => song.id === sharedAudioId).size, 0)
  const editedTitle = newSong.title + ' · 本机编辑'
  await changePendingTrack(sharedAudioId, newSong.audio.sha256, editedTitle)
  await downloadNew.click()
  await waitMessage('音频已下载并校验')
  const withAudio = (await stored()).find(song => song.id === sharedAudioId)
  assert.equal(withAudio.size, files.get(newSong.audio.name).length)
  assert.equal(withAudio.cloudPending, false)
  assert.equal(withAudio.title, editedTitle)
  assert.deepEqual(await checkAudioProgress(), progressBeforeAudio)
  passed.push('新增歌曲音频遇到404、取消、引用已变化均不挂载，成功后保留歌词和学习资料')

  const beforeRoundTrip = new Set(files.keys())
  await upload()
  const roundTripName = [...files.keys()].find(name => name.endsWith('.uta-backup') && !beforeRoundTrip.has(name))
  const roundTrip = await inspectCloudBackup(new Blob([files.get(roundTripName)]))
  const roundTripSong = roundTrip.catalogSongs.find(song => song.id === newId)
  assert.deepEqual(roundTripSong.lines, newSong.lines)
  assert.deepEqual(roundTripSong.catalogExtension, newSong.catalogExtension)
  assert.equal(roundTrip.manifest.progress.corrections[newId + ':10:0'], '')
  assert.equal(roundTrip.manifest.progress.lyricSnapshots[newId].extension, 'keep')
  await preview(roundTripName)
  assert.equal(await addButton.isDisabled(), true)
  passed.push('新增歌曲从 Windows 上传后重新读取，目录、行ID、读音及扩展字段保持，重复导入为零')

  await preview(sampleName)
  await confirmRestore()
  await page.waitForFunction(() => !document.querySelector('.cross-platform-preview'), { timeout: 30000 })
  await page.waitForFunction(() => document.body.innerText.includes('原创静音练习'), { timeout: 30000 })
  const restored = await stored()
  assert.equal(restored.length, 2)
  assert.equal(restored.find(song => song.id === 'local-example').cloudPending, true)
  assert.equal(restored.find(song => song.id === 'local-lyrics-example').lines[0].start, null)
  const actualProgress = await page.evaluate(() => JSON.parse(localStorage.getItem('uta-pronunciation-progress-v2')))
  assert.equal(actualProgress.lyricFontSize, 26)
  assert.equal(actualProgress.desktopTheme, 'crimson-blade')
  assert.equal(actualProgress.desktopFont, 'system')
  assert.equal(await page.evaluate(() => window.utaDesktop.loadCredential()), 'synthetic-old-key')
  assert.equal(await page.evaluate(() => window.utaDesktop.webDav('recoveryStatus')), null)
  const snapshotFolder = path.join(home, 'uta-data', 'backups', 'restore-snapshots')
  const snapshotName = (await fs.readdir(snapshotFolder)).filter(name => name.endsWith('.uta-backup')).sort().at(-1)
  const recoveryInspection = await inspectCloudBackup(new Blob([await fs.readFile(path.join(snapshotFolder, snapshotName))]))
  assert.equal(recoveryInspection.manifest.songs.length, imported.length)
  assert.equal(recoveryInspection.manifest.version, 2)
  passed.push('协议原创样例恢复到EXE，先存含纯歌词的完整恢复点，保留本机字体与AI密钥')

  await openPanel()
  corruptAudio = true
  await page.locator('.cross-platform-pending li').getByRole('button').click()
  await waitMessage('SHA256 校验失败')
  assert.equal((await stored()).find(song => song.id === 'local-example').size, 0)
  assert.equal((await stored()).find(song => song.id === 'local-example').cloudPending, true)
  corruptAudio = false
  await page.locator('.cross-platform-pending li').getByRole('button').click()
  await waitMessage('音频已下载')
  assert.equal((await stored()).find(song => song.id === 'local-example').size, audioBytes.length)
  assert.equal((await stored()).find(song => song.id === 'local-example').lines[0].text, header.catalog.songs[0].lines[0].text)
  passed.push('等长损坏音频拒绝落库，重试下载校验通过，歌词保持目录新资料')

  // Force a single storage write failure after the song transaction committed.
  // Rollback must restore the previous whole library and keep the durable point.
  await preview(published[0])
  const beforeRollback = await stored()
  await page.evaluate(() => {
    const original = Storage.prototype.setItem; let injected = false
    Storage.prototype.setItem = function (key, value) {
      if (!injected && key === 'uta-auto-annotations-v5' && localStorage.getItem('uta-cross-restore-pending-v1')) { injected = true; throw new Error('synthetic storage failure') }
      return original.call(this, key, value)
    }
  })
  await confirmRestore(); await waitMessage('已回滚原数据')
  assert.deepEqual(await stored(), beforeRollback)
  assert.equal(await page.evaluate(() => window.utaDesktop.webDav('recoveryStatus')), null)
  assert.equal(await page.evaluate(() => window.utaDesktop.loadCredential()), 'synthetic-old-key')
  passed.push('跨仓库恢复中途失败时回滚整库，原音频与AI设置保持')

  await client.close(); client = null
  await launch(); await openPanel()
  assert.equal(await page.locator('[name="cross-webdav-url"]').inputValue(), config.url)
  assert.equal(await page.locator('[name="cross-webdav-password"]').inputValue(), config.password)
  assert.equal((await stored()).find(song => song.id === 'local-example').size, audioBytes.length)
  passed.push('实际EXE重启后歌曲音频、互通配置与加密密码可继续读取')

  const beforeReuse = await stored(), getsBefore = requests.filter(item => item.method === 'GET' && item.url.includes('_uta-audio-')).length
  const fresh = structuredClone(header)
  fresh.catalog.songs[0].lines[0].translation = '原创修改后的译文'
  const sampleInspection = await inspectCloudBackup(new Blob([sampleBytes]))
  // Container lengths are always written from the actual blobs, not copied headers.
  const updatedCore = createLearningBackup([], sampleInspection.manifest)
  const updatedExtras = { ...fresh }; for (const key of ['coreSize', 'avatarSize', 'avatarType']) delete updatedExtras[key]
  const updatedSnapshot = createCloudBackup(updatedCore, updatedExtras)
  const updatedName = 'UTA-2026-10-27T23-59-59-000Z-newwords.uta-backup'
  files.set(updatedName, Buffer.from(await updatedSnapshot.arrayBuffer()))
  await preview(updatedName); await confirmRestore()
  await page.waitForFunction(() => !document.querySelector('.cross-platform-preview'))
  await page.waitForFunction(() => document.body.innerText.includes('原创静音练习'))
  const afterReuse = await stored()
  assert.equal(afterReuse.find(song => song.id === 'local-example').size, beforeReuse.find(song => song.id === 'local-example').size)
  assert.equal(afterReuse.find(song => song.id === 'local-example').cloudPending, false)
  assert.equal(afterReuse.find(song => song.id === 'local-example').lines[0].translation, '原创修改后的译文')
  assert.equal(requests.filter(item => item.method === 'GET' && item.url.includes('_uta-audio-')).length, getsBefore)
  passed.push('恢复相同音频的新资料快照复用实际本机字节，同时应用新歌词资料，不额外下载')

  // Simulate a process interruption after the durable journal, with the key
  // already changed. Reopening must show recovery and retain the original point.
  const recoveryName = (await fs.readdir(snapshotFolder)).filter(name => name.endsWith('.uta-backup')).sort().at(-1)
  const expectedRecovery = await inspectCloudBackup(new Blob([await fs.readFile(path.join(snapshotFolder, recoveryName))]))
  await page.evaluate(async name => {
    const ai = JSON.parse(localStorage.getItem('uta-ai-provider-v1'))
    await window.utaDesktop.webDav('restoreBegin', { name, ai: { ...ai, api_key: 'synthetic-pre-crash-key', rememberKey: true } })
    localStorage.setItem('uta-cross-restore-pending-v1', 'true')
    await window.utaDesktop.saveCredential('synthetic-crashed-new-key')
    const request = indexedDB.open('uta-local-song-library', 1)
    const db = await new Promise(resolve => { request.onsuccess = () => resolve(request.result) })
    await new Promise((resolve, reject) => { const tx = db.transaction('songs', 'readwrite'); tx.objectStore('songs').clear(); tx.oncomplete = () => { db.close(); resolve() }; tx.onabort = () => reject(tx.error) })
  }, recoveryName)
  await client.close(); client = null
  await launch()
  await page.getByText('上次恢复可能中断', { exact: true }).waitFor()
  assert.equal(await page.locator('[name="cross-webdav-url"]').inputValue(), config.url)
  await page.getByRole('button', { name: '数据管理', exact: true }).click()
  await page.getByRole('group', { name: '数据管理分类' }).getByRole('button', { name: '本地备份', exact: true }).click()
  await page.locator('.settings-data-card input[type="file"]').setInputFiles(path.join(snapshotFolder, recoveryName))
  await page.getByRole('dialog', { name: '确认恢复备份', exact: true }).waitFor()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '覆盖当前数据并恢复', exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('.backup-dialog'), { timeout: 30000 })
  await page.waitForFunction(() => localStorage.getItem('uta-cross-restore-pending-v1') === null, { timeout: 30000 })
  assert.equal((await stored()).length, expectedRecovery.manifest.songs.length)
  assert.equal(await page.evaluate(() => window.utaDesktop.loadCredential()), 'synthetic-pre-crash-key')
  assert.equal(await page.evaluate(() => window.utaDesktop.webDav('recoveryStatus')), null)
  passed.push('中断后重启自动显示恢复提示，手动恢复完整恢复点，并还原独立加密的旧AI密钥')

  await openPanel()
  const autoSwitch = () => page.getByRole('checkbox', { name: '导入歌曲后自动上传', exact: true })
  assert.equal(await autoSwitch().isChecked(), true)
  async function saveAutoUpload(enabled) {
    await autoSwitch().setChecked(enabled)
    await page.getByRole('button', { name: '保存配置', exact: true }).click()
    await waitMessage('连接配置已保存')
  }
  async function openImport() {
    await page.getByRole('button', { name:'关闭设置', exact:true }).click()
    await client.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      contents.sendInputEvent({ type:'keyDown', keyCode:'O', modifiers:['control'] })
      contents.sendInputEvent({ type:'keyUp', keyCode:'O', modifiers:['control'] })
    })
    await page.locator('.song-import-dialog').waitFor()
  }
  const autoSnapshots = () => [...files.keys()].filter(name => /-songs-[a-f0-9]{8}\.uta-backup$/.test(name))
  const pendingSongs = async () => (await stored()).filter(song => song.desktopCloudUploadPending)
  const localAudio = name => ({ name: name + '.wav', mimeType:'audio/wav', buffer:audioBytes })
  const localLyrics = (name, title) => ({ name: name + '.lrc', mimeType:'text/plain',
    buffer: Buffer.from('[ti:' + title + ']\n[ar:UTA]\n[00:00.00]星を見よう。\n') })
  await saveAutoUpload(false)
  await openImport()
  const single = page.locator('.song-import-dialog')
  await single.locator('input[type=file][accept*="audio"]').setInputFiles(localAudio('single-auto'))
  await single.locator('input[type=file][accept*=".lrc"]').setInputFiles(localLyrics('single-auto', '自动上传原创单曲'))
  await single.locator('.import-preview').waitFor()
  await page.waitForFunction(() => document.querySelector('.desktop-import-steps button[aria-pressed=true]')?.textContent.includes('核对歌词'))
  await single.locator('.desktop-import-steps button').nth(2).click()
  await single.locator('.song-import-submit').click()
  await single.waitFor({ state:'hidden' })
  assert.deepEqual((await pendingSongs()).map(song => song.title), ['自动上传原创单曲'])
  await openPanel()
  await page.waitForTimeout(5500)
  assert.equal(autoSnapshots().length, 0)
  await client.close(); client = null
  await launch(); await openPanel()
  assert.equal(await autoSwitch().isChecked(), false)
  assert.deepEqual((await pendingSongs()).map(song => song.title), ['自动上传原创单曲'])

  failAutoSnapshot = true
  await saveAutoUpload(true)
  await waitMessage('自动上传失败，稍后重试。')
  assert.equal(autoSnapshots().length, 0)
  assert.equal((await pendingSongs()).length, 1)
  failAutoSnapshot = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await waitMessage('已自动上传 1 首新歌')
  assert.equal((await pendingSongs()).length, 0)
  assert.equal(autoSnapshots().length, 1)
  let snapshot = await inspectCloudBackup(new Blob([files.get(autoSnapshots()[0])]))
  assert.equal(snapshot.extras.scope, 'new-songs')
  assert.deepEqual(snapshot.catalogSongs.map(song => song.title), ['自动上传原创单曲'])
  assert.equal(snapshot.extras.ai, undefined)
  assert.deepEqual(snapshot.extras.chats, [])
  assert.equal(snapshot.extras.profile.nickname, '')
  assert.equal(snapshot.catalogSongs[0].cloudAudio.sha256, sha(audioBytes))
  await preview(autoSnapshots()[0])
  assert.equal(await page.getByText('整份覆盖恢复', { exact:true }).count(), 0)
  passed.push('单曲导入可排队跨重启，云端失败保留任务，网络恢复后仅上传新歌和必要资料')

  await openImport()
  await page.locator('.song-import-dialog').getByRole('button', { name:'批量导入', exact:true }).click()
  const batch = page.locator('.batch-import-dialog')
  await batch.getByLabel('批量选择音频文件', { exact:true }).setInputFiles([localAudio('batch-first'), localAudio('batch-second')])
  await batch.getByLabel('批量选择歌词文件', { exact:true }).setInputFiles([
    localLyrics('batch-first','批量自动上传一'), localLyrics('batch-second','批量自动上传二'),
  ])
  const beforeAudioWrites = requests.filter(item => item.method === 'PUT' && item.url.includes('_uta-audio-')).length
  await batch.getByRole('button', { name:'导入选中的 2 首歌曲', exact:true }).click()
  await batch.waitFor({ state:'hidden' })
  await openPanel()
  await waitMessage('已自动上传 2 首新歌')
  assert.equal(autoSnapshots().length, 2)
  snapshot = await inspectCloudBackup(new Blob([files.get(autoSnapshots()[1])]))
  assert.deepEqual(snapshot.catalogSongs.map(song => song.title).sort(), ['批量自动上传一','批量自动上传二'])
  assert.equal(requests.filter(item => item.method === 'PUT' && item.url.includes('_uta-audio-')).length, beforeAudioWrites)
  assert.equal((await pendingSongs()).length, 0)
  passed.push('批量导入合并为一次自动上传，按 SHA256 复用已有音频')
  assert.deepEqual(failures, [])
  await fs.writeFile(path.join(evidence, 'cross-platform-desktop-20261027.json'), JSON.stringify({ passed, failures, requests: requests.map(({ method, url }) => ({ method, name: url.slice('/uta/'.length) })), boundary: 'Actual isolated Windows EXE, original protocol sample, local HTTP mock injected only into test transport; real public WebDAV and Android device not tested.' }, null, 2))
  console.log(JSON.stringify({ passed: passed.length, checks: passed, failures }, null, 2))
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(evidence, 'cross-platform-failure-20261027.png') }).catch(() => {})
  console.error(JSON.stringify({ passed, failures }, null, 2)); throw error
} finally {
  if (client) await client.close().catch(() => {})
  await new Promise(resolve => mock.close(resolve))
}
