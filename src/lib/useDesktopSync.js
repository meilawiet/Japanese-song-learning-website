import { useEffect, useRef, useState } from 'react'
import { setRetry, historyLog, nextSyncDelay, readSyncState, markDirty, synchronize } from './desktopSync.js'
import { identifySongs, localAudioHashes } from './desktopCloudIdentity.js'
import { cleanDesktopHistory, resumeReceipts, digestAudio, listCrossPlatformSnapshots, previewCrossPlatformSnapshot, uploadCrossPlatformSnapshot, tryStartDesktopWebDavOperation } from './desktopCrossPlatform.js'
import { sharedProgress } from './cloudAudioCatalog.js'

import { receipts } from './desktopHistory.js'

export async function autoClean(config,name,active,signal){
  if(!name || config.autoPrune!==true || !active() || readSyncState(config).pending)return ''
  try{
    const saved=await window.utaDesktop.webDav('load')
    if(saved.url!==config.url||saved.username!==config.username||saved.autoPrune!==true||saved.keepRecent!==config.keepRecent)return ''
    const n=await cleanDesktopHistory(config,{requiredLatest:name,active,signal})
    if(!n)return ''
    historyLog(config,'已清理 '+n+' 份历史备份')
    return '，已清理 '+n+' 份历史备份'
  }catch{
    await listCrossPlatformSnapshots(config,signal,false).catch(()=>{})
    historyLog(config,'清理已停止，请刷新历史备份')
    return '，清理已停止，请刷新历史备份'
  }
}
export async function runDesktopSync(config,collect,options={}) {
  const active=()=>!options.signal?.aborted && (!options.automatic || (!document.hidden && !options.hidden?.()))
  const recovered=await resumeReceipts(config,options.signal)
  const localReceipts=receipts(config,localStorage)
  const result=await synchronize({
    config, automatic:options.automatic, reviewOnly:options.reviewOnly,
    list:async()=> (await listCrossPlatformSnapshots(config,options.signal,false)).filter(f=>!localReceipts[f.name]?.quarantined),
    download:name=>previewCrossPlatformSnapshot(config,name,options),
    inspect:value=>value,
    compare:async(local,remote)=>{
      const hashes=await localAudioHashes(local,remote,blob=>digestAudio(blob,options.signal))
      const {added,conflicts}=identifySongs(local,remote,hashes)
      return {added,similar:conflicts.map(x=>x.id)}
    },
    create:async()=>{
      const data=await collect(false)
      data.state.progress=sharedProgress(data.state.progress)
      data.songs=data.songs.map(({desktopCloudUploadPending,desktopCloudImportId,...song})=>song)
      return data
    },
    upload:async (data,checkpoint)=>{
      if(options.automatic && (document.hidden || options.hidden?.())) throw Error('窗口已隐藏')
      return (await uploadCrossPlatformSnapshot(config,data,{...options,checkpoint,active})).name
    }
  })
  setRetry(config,false)
  if(!recovered.length)result.result+=await autoClean(config,result.uploaded,active,options.signal)
  if(Object.values(localReceipts).some(r=>r?.quarantined))result.result+='。存在校验异常的快照，已隔离并保留'
  return result
}

export function useDesktopSync(ready,collect,inputs) {
  const [status,setStatus]=useState({})
  const latest=useRef()
  latest.current=collect
  const controller=useRef()
  const previous=useRef()
  useEffect(()=>{
    if(previous.current && inputs.some((x,i)=>x!==previous.current[i])) controller.current?.edit()
    previous.current=inputs
  },inputs)
  useEffect(()=>{
    if(!ready) return
    let hidden=false, stopped=false, timer, running=false, config, retryAt=0, first=true
    const start=Date.now()
    function schedule(delay) {
      clearTimeout(timer)
      if(stopped || hidden || document.hidden || !navigator.onLine || running || !config?.url) return
      const v=readSyncState(config)
      const last=v.last || start
      const dirty=v.outbox?.at
      const wait=nextSyncDelay(config,last,Date.now(),dirty)
      if(wait===null) return
      const due=retryAt || (delay!=null ? Date.now()+delay :
        first && config.startup ? start :
        v.pending || (dirty && v.outbox.deferred) ? last+(config.mode==='realtime'?600000:config.syncSeconds*1000) :
        Date.now()+wait)
      timer=setTimeout(attempt,Math.max(0,Math.min(2147483647,due-Date.now())))
    }
    function refresh() {
      if(stopped || !config?.url) return
      const v=readSyncState(config)
      const label=v.pending?'云端待核对':v.log[0]?.result==='同步失败'?'同步失败':
        v.outbox?'等待同步':v.digest?'已同步':'尚未同步'
      setStatus({...v,label,legacy:config.autoUpload})
    }
    async function attempt() {
      if(running || stopped || hidden || document.hidden || !navigator.onLine) return
      const release=tryStartDesktopWebDavOperation()
      if(!release) { retryAt=0; return schedule(2000) }
      running=true
      first=false
      retryAt=0
      const c=config
      setStatus(v=>({...v,label:'正在同步',phase:'checking'}))
      let delay
      try {
        if(await window.utaDesktop.webDav('recoveryStatus')) throw Error('恢复未完成')
        const result=await runDesktopSync(c,latest.current,{automatic:true,hidden:()=>hidden||stopped})
        if(c.mode==='realtime' && result.confirmed && readSyncState(c).outbox) delay=0
      } catch {
        retryAt=setRetry(c,true)
      } finally {
        release()
        running=false
        refresh()
        schedule(delay)
      }
    }
    function edit() {
      if(!config?.url || config.autoUpload) return
      try { markDirty(config) }
      catch { setStatus({label:'本机空间不足，无法记录同步状态'}); return }
      if(!running) { refresh(); schedule() }
    }
    async function load() {
      clearTimeout(timer)
      try {
        config=await window.utaDesktop.webDav('load')
        if(stopped) return
        retryAt=config.url ? readSyncState(config).retryAt||0 : 0
        if(!config.url) {setStatus({});return}
        refresh()
        schedule()
      } catch { if(!stopped) setStatus({label:'同步失败'}) }
    }
    function change(){ if(!running && config?.url){retryAt=readSyncState(config).retryAt||0;refresh();schedule()} }
    function resume(){retryAt=0;schedule(0)}
    function visibility(){schedule()}
    const unsubscribe=window.utaDesktop.onSyncVisibility?.(visible=>{
      hidden=!visible
      schedule()
    })
    controller.current={edit}
    const events={'uta:desktop-webdav-settings':load,'uta:sync-state':change,online:resume,offline:visibility,
      'uta:profile-changed':edit,'uta:chats-changed':edit,'uta:ai-settings':edit}
    for(const [name,fn] of Object.entries(events)) window.addEventListener(name,fn)
    document.addEventListener('visibilitychange',visibility)
    load()
    return ()=>{
      stopped=true
      unsubscribe?.()
      controller.current=null
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',visibility)
      for(const [name,fn] of Object.entries(events)) window.removeEventListener(name,fn)
    }
  },[ready])
  return status
}
