import { useEffect,useRef } from 'react'
import { readWebDavSettings,loadWebDavSettings,webDavBusy,withWebDavLock } from '../lib/webDav'
import {queuedSyncDelay,readSyncState,SYNC_EVENT,retryDelay,retryWait,recordSync} from '../lib/cloudSync.js'
import {syncClient} from '../lib/cloudSyncClient.js'
// 自动同步仅在用户开启且应用可见时运行，不静默覆盖本机。
/* 保留原来固定每分钟检查的实现，供对照。
export default function WebDavAutoSync({onCreateBackup,onNotice}) {
  const create=useRef(onCreateBackup),notice=useRef(onNotice);create.current=onCreateBackup;notice.current=onNotice
  useEffect(()=>{
    let active=true,busy=false
    async function tick(){const settings=readWebDavSettings(),revision=localStorage.getItem('uta-cloud-revision-v1');if(!active||busy||document.visibilityState!=='visible'||!settings.auto||!settings.url||!revision||revision===localStorage.getItem('uta-webdav-last-upload-revision'))return;busy=true
      try{await withWebDavLock(async()=>{const config=await loadWebDavSettings();if(!config.auto||!active)return;await webDavList(config);const blob=await create.current(config.includeKey);await webDavUpload(config,blob,backupName());localStorage.setItem('uta-webdav-last-upload-revision',revision);notice.current('数据已自动备份到 WebDAV。')})}catch(failure){notice.current(`自动同步失败：${failure.message}`)}finally{busy=false}}
    const timer=setInterval(tick,60000);return()=>{active=false;clearInterval(timer)}
  },[]);return null
}
*/
// 按用户配置的秒数检查变更，记住上次检查时间；重新打开应用后补做已到期检查。
/* 旧定时器只上传本机变更，保留对照。
export default function WebDavAutoSync({onCreateBackup,onNotice}) {
  const create=useRef(onCreateBackup),notice=useRef(onNotice);create.current=onCreateBackup;notice.current=onNotice
  useEffect(()=>{
    let active=true,busy=false,timer
    const checkKey='uta-webdav-last-check'
    function schedule(){
      clearTimeout(timer);if(!active)return
      const config=readWebDavSettings(),seconds=syncSeconds(config)
      if(!config.auto||!seconds||!config.url)return
      let last=Number(localStorage.getItem(checkKey))
      if(!Number.isFinite(last)||last<=0){last=Date.now();localStorage.setItem(checkKey,String(last))}
      // 最长一分钟重新计算一次等待时间，避免系统定时器溢出；实际联网仍按用户的周期执行。
      const wait=document.visibilityState==='visible'?Math.max(100,Math.min(60000,last+seconds*1000-Date.now())):60000
      timer=setTimeout(tick,wait)
    }
    async function tick(){
      if(!active)return
      const settings=readWebDavSettings(),last=Number(localStorage.getItem(checkKey))
      if(busy||document.visibilityState!=='visible'||!syncDue(settings,last)){schedule();return}
      const revision=localStorage.getItem('uta-cloud-revision-v1')
      if(!revision||revision===localStorage.getItem('uta-webdav-last-upload-revision')){localStorage.setItem(checkKey,String(Date.now()));schedule();return}
      busy=true
      let lockBusy=false
      try{await withWebDavLock(async()=>{localStorage.setItem(checkKey,String(Date.now()));const config=await loadWebDavSettings();if(!config.auto||!syncSeconds(config)||!active)return;await webDavList(config);const blob=await create.current(config.includeKey);await webDavUpload(config,blob,backupName());localStorage.setItem('uta-webdav-last-upload-revision',revision);if(active)notice.current('数据已自动备份到 WebDAV。')})}
      catch(failure){
        if(failure?.message==='正在进行云端操作，请稍后。'){lockBusy=true}
        else{localStorage.setItem(checkKey,String(Date.now()));if(active)notice.current(`自动同步失败：${failure.message}`)}
      }finally{
        busy=false
        if(lockBusy&&active){clearTimeout(timer);timer=setTimeout(tick,15000)}
        else schedule()
      }
    }
    schedule();window.addEventListener('uta:webdav-settings',schedule);document.addEventListener('visibilitychange',schedule)
    return()=>{active=false;clearTimeout(timer);window.removeEventListener('uta:webdav-settings',schedule);document.removeEventListener('visibilitychange',schedule)}
  },[])
  return null
}

*/
// 应用可见时运行；失败间隔递增，恢复网络后补做。传输期间的新变更仍需下一轮处理。
export default function WebDavAutoSync({onCreateBackup,onNotice,paused=false}) {
  const latest=useRef({})
  latest.current={onCreateBackup,onNotice,paused}
  useEffect(()=>{
//     let alive=true,busy=false,timer,dirtyAt=0,retryAt=0,failures=0
    let alive=true,busy=false,timer,retryAt=0,failures=0
    const key='uta-webdav-last-check'
    // 上次失败在重新启动后仍按剩余时间重试；账号或设置变更时清除。
    const pendingRetry=readSyncState(readWebDavSettings()).retry
    if(pendingRetry){failures=pendingRetry.failures;retryAt=pendingRetry.at}
    let startup=!!readWebDavSettings().startup
    const visible=()=>alive&&document.visibilityState==='visible'&&navigator.onLine!==false
    function schedule(){
      clearTimeout(timer)
//       if(!visible()||busy)return
      if(!visible()||busy||webDavBusy())return
      const config=readWebDavSettings()
      if(!config.auto||!config.url)return
      const now=Date.now()
//       const delay=nextSyncDelay(config,Number(localStorage.getItem(key)),now,dirtyAt,startup)
      // 从当前账号读取最近编辑时间，应用重开、联网及回前台均使用同一队列。
      const state=readSyncState(config)
      const delay=queuedSyncDelay(config,state,Number(localStorage.getItem(key)),now,startup)
      if(delay===null)return
      // 原 const wait=Math.max(delay,retryAt-now,latest.current.paused?15000:0)
      const wait=retryWait(delay,retryAt,now,latest.current.paused)
      timer=setTimeout(wait>2147483647?schedule:tick,Math.min(2147483647,wait))
    }
    async function tick(){
      if(!visible()||latest.current.paused||busy){schedule();return}
      busy=true
      let uploaded=false
      try{
        await withWebDavLock(async()=>{
          const config=await loadWebDavSettings()
          if(!visible()||!config.auto||latest.current.paused)return
          startup=false
//           dirtyAt=0
          // 在同步引擎确认成功之前，保留本机待上传标记。
          const before=readSyncState(config).pending?.key
          const result=await syncClient(config,latest.current.onCreateBackup,{
            automatic:true,active:()=>alive&&!latest.current.paused
          })
          uploaded=!!result?.uploaded&&!readSyncState(config).outbox?.immediate
          localStorage.setItem(key,String(Date.now()))
          failures=retryAt=0
          if(alive&&result?.pending&&before!==result.pending.key)latest.current.onNotice(result.message)
        })
        // 成功写入并释放锁后刷新打开的云同步页，不传递任何云端内容。
        if(alive&&uploaded)window.dispatchEvent(new Event('uta:sync-uploaded'))
      }catch(error){
        const locked=error.message==='正在进行云端操作，请稍后。'
        // 原 retryAt 只保存在内存中，退出后失效。
        retryAt=Date.now()+(locked?15000:retryDelay(failures++))
        if(!locked&&alive)try{
          recordSync(readWebDavSettings(),{retry:{at:retryAt,failures}},'连接或校验失败，稍后重试')
        }catch{/* 本机空间不足时仍保留内存调度 */}
        if(!locked&&alive&&failures===1)latest.current.onNotice('云同步失败，稍后自动重试。')
      }finally{busy=false;schedule()}
    }
//     function changed(){dirtyAt=Date.now();schedule()}
//     function settings(){dirtyAt=0;failures=retryAt=0;startup=false;schedule()}
    function settings(){failures=retryAt=0;startup=false;schedule()}
    function idle(){
      if(!readSyncState(readWebDavSettings()).retry)failures=retryAt=0
      schedule()
    }
    // 原 function online(){retryAt=0;schedule()} 可能继续等待原定间隔。
    function online(){retryAt=failures?Date.now():0;schedule()}
//     const events=[[window,DIRTY_EVENT,changed],[window,'uta:webdav-settings',settings],
    // 存储不足时及时告知，不能把已存在本机的数据表述成云端已同步。
    function queueError(){latest.current.onNotice('本机修改已保留，无法记录待同步状态，请检查存储空间。')}
    const events=[[window,'uta:sync-queue-error',queueError],[window,SYNC_EVENT,schedule],[window,'uta:webdav-idle',idle],[window,'uta:webdav-settings',settings],
      [document,'visibilitychange',schedule],[window,'online',online],[window,'offline',schedule]]
    for(const [target,type,listener] of events)target.addEventListener(type,listener)
    schedule()
    return ()=>{alive=false;clearTimeout(timer);for(const [target,type,listener] of events)target.removeEventListener(type,listener)}
  },[])
  return null
}
