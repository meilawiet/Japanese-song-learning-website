// 恢复点使用 WebDAV 模块已注册的原生凭据桥。
import {protectedImport,recoverPending} from './cloudRecovery.js'
import {PLAYLISTS_STORAGE_KEY} from './songLibrary.js'
import {MERGE_KEYS,collectionWrites} from './cloudMerge.js'
// 旧整包封装入口：import { createCloudBackup } from './cloudBackup'
import { reuseCatalogAudio } from './cloudSongBackup.js'
import { digestCloudAudio,credentials as secrets } from './webDav.js'
import { loadAiSettingsFromDevice, saveAiSettings } from './aiSettings.js'
import { readLocalProfile, loadAvatarBlob, saveLocalProfile } from './localProfile.js'
import { listLyricChats, replaceLyricChats } from './lyricChatStore.js'
import { BACKUP_STORAGE_KEYS, songsFromLearningBackup } from './learningBackup.js'
import { loadLocalSongs, replaceLocalSongs } from './localSongStore.js'
// 中文说明：日常跨端导歌独立于整份恢复，保留本机已有歌曲与学习记录。
import { importCloudSongs } from './cloudSongImport.js'
import { RECENT_SONGS_KEY, normalizeRecentSongIdsForCloud, readRecentSongIds, saveRecentSongIds } from './recentSongs.js'
// 整份备份携带学习统计，日常只添加新歌入口不写此键。
import { STUDY_STATS_KEY, STUDY_STATS_EVENT, readStudyStats, isValidCloudStudyStats } from './studyStats.js'

export async function collectCloudExtras(includeKey = false, options = {}) {
  const storage = options.storage || localStorage
  const loadAi = options.loadAiSettingsFromDevice || loadAiSettingsFromDevice
  const readProfile = options.readLocalProfile || readLocalProfile
  const loadAvatar = options.loadAvatarBlob || loadAvatarBlob
  const listChats = options.listLyricChats || listLyricChats
  const settings = await loadAi()
  const { api_key, ...ai } = settings
  // 用户主动选择包含密钥时才写入备份；绝不包含 WebDAV 账号密码。
  if (includeKey) ai.api_key = api_key
  const profile = { nickname: 'UTA 学习者', ...readProfile() }
  const avatar = profile.avatarStored ? await loadAvatar() : null
  const learn = storage.getItem('uta-recent-learn-v1')
  const sing = storage.getItem('uta-recent-sing-v1')
  const recent = { learn, sing }
  if (options.includeRecentSongs !== false) {
    const rawRecent = Array.isArray(options.recentSongIds)
      ? options.recentSongIds
      : readRecentSongIds(storage, typeof learn === 'string' ? learn : '')
    recent.songs = normalizeRecentSongIdsForCloud(rawRecent, options.validSongIds ?? null)
  }
  // 原返回值：return { extras: { profile, chats: await listChats(), ai, recent }, avatar }
  return { extras: { profile, chats: await listChats(), ai, recent, studyStats: readStudyStats(storage) }, avatar }
}

// 恢复点仅用于安卓写入，普通预览和 Web 端沿用原逻辑。密钥只存加密槽或当前会话。
// 独立密钥槽不进入云快照。
function recoveryAdapters(){
  const slot='recovery'
  let temporary=''
  return {
    storage:localStorage,replaceSongs:replaceLocalSongs,
    saveSecret:async value=>{
      temporary=sessionStorage.getItem('uta-ai-key-v1')||''
      await secrets.save({slot,value})
    },
    clearSecret:()=>secrets.clear({slot}),
    async restoreExtras({extras,avatar}){
      const ai=extras.ai
      const api_key=ai.rememberKey?(await secrets.load({slot})).value:temporary
      await saveLocalProfile(extras.profile,avatar)
      await replaceLyricChats(extras.chats)
      await saveAiSettings({...ai,api_key:api_key||''})
    }
  }
}
export async function resumeCloudRecovery(){
  const adapters=recoveryAdapters()
  const restored=await recoverPending(adapters)
  // 冷启动恢复点回滚统计后，通知界面重新读取本机值。
  if(restored)globalThis.window?.dispatchEvent?.(new Event(STUDY_STATS_EVENT))
  // 上次事务成功后若来不及清理加密槽，在下次冷启动补做。
  if(!restored)await adapters.clearSecret().catch(()=>{})
  return restored
}
export async function restoreWithRecovery(inspection,options){
  if(options.androidRecovery!==true||options.mode==='preview')return restoreCloudData(inspection,options)
  return protectedImport(prepare=>restoreCloudData(inspection,{...options,adapters:{prepare}}),recoveryAdapters())
}

// 恢复前保留本机原数据；任何部分失败时逐项独立回滚，不让单步二次异常跳过其余可恢复数据。
export async function restoreCloudData(inspection, options = {}) {
  const syncRecentSongs = options.syncRecentSongs !== false
  const adapters = options.adapters || {}
  // 中文说明：云目录默认只添加新歌；整份恢复必须由界面明确传入 replace。
  if (inspection.cloudCatalog && options.mode !== 'replace') {
    // 旧版合并请求不得写入，所有预览只计算本机可追加的歌曲。
    if (options.mode==='merge') throw new Error('仅支持添加新歌，请重新预览。')
    return importCloudSongs(inspection, { ...adapters, syncRecentSongs,
      loadSongs:adapters.loadSongs||adapters.loadLocalSongs,replaceSongs:adapters.replaceSongs||adapters.replaceLocalSongs,
      digestAudio:adapters.digestCloudAudio||digestCloudAudio,
      // 原 preview:options.mode==='preview',merge:options.mode==='merge',expected:options.expected
      preview:options.mode==='preview',addOnlyPreview:true,merge:false })

  }
  const storage = adapters.storage || localStorage
  // 防止直接调用恢复入口绕过头部校验；旧快照不触碰本机统计。
  if (inspection.extras.studyStats !== undefined && !isValidCloudStudyStats(inspection.extras.studyStats)) throw new Error('学习统计格式无效。')
  const loadSongs = adapters.loadLocalSongs || loadLocalSongs
  const replaceSongs = adapters.replaceLocalSongs || replaceLocalSongs
  const digestAudio = adapters.digestCloudAudio || digestCloudAudio
  const collectExtras = adapters.collectCloudExtras || ((flag) => collectCloudExtras(flag, { includeRecentSongs: syncRecentSongs, storage }))
  const saveProfile = adapters.saveLocalProfile || saveLocalProfile
  const replaceChats = adapters.replaceLyricChats || replaceLyricChats
  const saveAi = adapters.saveAiSettings || saveAiSettings
  const builtinSongIds = Array.isArray(options.builtinSongIds) ? options.builtinSongIds : []

  const previousSongs = await loadSongs()
  const previous = await collectExtras(true)
  const snapshotKeys = [
    ...Object.values(BACKUP_STORAGE_KEYS),
    ...MERGE_KEYS,
    // 原始统计字符串进入内存回滚与持久恢复点，保留缺失状态。
    STUDY_STATS_KEY,
    'uta-local-profile-v1',
    'uta-recent-learn-v1',
    'uta-recent-sing-v1',
    ...(syncRecentSongs ? [RECENT_SONGS_KEY] : []),
  ]
  const snapshot = Object.fromEntries(snapshotKeys.map(key => [key, storage.getItem(key)]))

  async function applyExtras(extras, avatar, restoredValidIds) {
    // 必须直接写入并传播存储异常，不能使用吞掉写入异常的 saveStudyStats。
    if (extras.studyStats !== undefined) {
      const { version, totalMs, days } = extras.studyStats
      storage.setItem(STUDY_STATS_KEY, JSON.stringify({ version, totalMs, days }))
      globalThis.window?.dispatchEvent?.(new Event(STUDY_STATS_EVENT))
    }
    const profile = { ...extras.profile, avatarStored: Boolean(avatar) }
    await saveProfile(profile, avatar)
    await replaceChats(extras.chats)
    // 原来只要有密钥就永久保存；恢复时保留用户原先的记住密钥选择。
    if (extras.ai) await saveAi({ ...extras.ai, api_key: extras.ai.api_key || '', rememberKey: Boolean(extras.ai.rememberKey) && Boolean(extras.ai.api_key) })
    for (const [field, key] of [['learn', 'uta-recent-learn-v1'], ['sing', 'uta-recent-sing-v1']]) {
      const value = extras.recent?.[field]
      if (typeof value === 'string' && value && restoredValidIds.has(value)) storage.setItem(key, value)
      else storage.removeItem(key)
    }
    if (syncRecentSongs) {
      if (Array.isArray(extras.recent?.songs)) {
        const cleaned = normalizeRecentSongIdsForCloud(extras.recent.songs, restoredValidIds)
        saveRecentSongIds(storage, cleaned, { strict: true })
      } else {
        const fallbackLearn = typeof extras.recent?.learn === 'string' && restoredValidIds.has(extras.recent.learn)
          ? [extras.recent.learn]
          : null
        if (fallbackLearn) saveRecentSongIds(storage, fallbackLearn, { strict: true })
        else storage.removeItem(RECENT_SONGS_KEY)
      }
    }
  }

  // 整份恢复还会改动头像、个人资料、AI 设置和对话。
  if(adapters.prepare)await adapters.prepare({songs:previousSongs,previous,
    before:{...snapshot,'uta-ai-provider-v1':storage.getItem('uta-ai-provider-v1')}})
  try {
    // 仅复用匹配的原始音频，新目录里的歌词、时间戳、封面等资料始终覆盖旧资料。
    const catalogSongs = inspection.cloudCatalog ? await reuseCatalogAudio(inspection.manifest.songs, previousSongs, digestAudio) : null
    const restoredSongs = catalogSongs || songsFromLearningBackup(inspection)
    const restoredValidIds = new Set([...builtinSongIds, ...restoredSongs.map(song => song.id)])
    await replaceSongs(restoredSongs)
    for (const [field, key] of Object.entries(BACKUP_STORAGE_KEYS)) storage.setItem(key, JSON.stringify(inspection.manifest[field] || {}))
    // 旧快照没有熟词和歌单扩展时，保留本机集合。
    if(inspection.extras.syncV2){
      const writes=collectionWrites(inspection.extras.syncV2,JSON.parse(storage.getItem(PLAYLISTS_STORAGE_KEY)||'[]'))
      for(const [key,value] of Object.entries(writes))storage.setItem(key,value)
    }
    await applyExtras(inspection.extras, inspection.avatar, restoredValidIds)
  } catch (failure) {
    let rollbackFailed = false
    try { await replaceSongs(previousSongs) } catch { rollbackFailed = true }
    try {
      const profile = { ...previous.extras.profile, avatarStored: Boolean(previous.avatar) }
      await saveProfile(profile, previous.avatar)
    } catch { rollbackFailed = true }
    try { await replaceChats(previous.extras.chats) } catch { rollbackFailed = true }
    if (previous.extras.ai) {
      try {
        await saveAi({
          ...previous.extras.ai,
          api_key: previous.extras.ai.api_key || '',
          rememberKey: Boolean(previous.extras.ai.rememberKey) && Boolean(previous.extras.ai.api_key),
        })
      } catch { rollbackFailed = true }
    }
    for (const [key, value] of Object.entries(snapshot)) {
      try {
        if (value === null) storage.removeItem(key)
        else storage.setItem(key, value)
      } catch { rollbackFailed = true }
    }
    if (rollbackFailed) {
      throw new Error('恢复与回滚未完成，请保留本机数据并重新恢复原备份。')
    }
    // 回滚成功后刷新统计，避免界面残留已撤回的云端值。
    globalThis.window?.dispatchEvent?.(new Event(STUDY_STATS_EVENT))
    throw failure
  }
}
