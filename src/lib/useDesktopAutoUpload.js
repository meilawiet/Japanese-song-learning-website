import { useEffect, useRef, useState } from 'react'
import { tryStartDesktopWebDavOperation, uploadCrossPlatformSnapshot } from './desktopCrossPlatform.js'

import { readSyncState, setRetry } from './desktopSync.js'
const UPLOAD_DELAY = 5000
const RETRY_DELAY = 30000
const idle = { phase: 'idle' }

export function useDesktopAutoUpload({ ready, pending, collect, onUploaded }) {
  const [status, setStatus] = useState(idle)
  const latest = useRef(null)
  const running = useRef(false)
  latest.current = { ready, collect, onUploaded }

  useEffect(() => {
    if (!ready || !pending) return
    let disposed = false
    let timer
    let retry = true, retryDelay = RETRY_DELAY, online = false, hidden = false

    function schedule(delay) {
      if (disposed || hidden || document.hidden || !navigator.onLine) return
      clearTimeout(timer)
      timer = setTimeout(attempt, delay)
    }

    async function attempt() {
      if (disposed || hidden || document.hidden || !navigator.onLine || !latest.current.ready) return
      if (running.current) { schedule(UPLOAD_DELAY); return }

      const release = tryStartDesktopWebDavOperation()
      if (!release) { schedule(UPLOAD_DELAY); return }
      running.current = true
      retry = true
      let config
      setStatus({ phase: 'checking' })
      try {
        config = await window.utaDesktop.webDav('load')
        if (disposed || !latest.current.ready) { setStatus(idle); return }
        if (!config.autoUpload || !config.url || !config.username || !config.password) {
          retry = false
          setStatus(idle)
          return
        }
        const state=readSyncState(config)
        if(state.pending){retry=false;setStatus(idle);return}
        if(!online && state.retryAt>Date.now()){retryDelay=state.retryAt-Date.now();setStatus(idle);return}
        online=false
        const recovery = await window.utaDesktop.webDav('recoveryStatus')
        if (recovery || disposed || !latest.current.ready) { setStatus(idle); return }
        const data = await latest.current.collect()
        if (disposed || !latest.current.ready) { setStatus(idle); return }
        if (!data.songs.length) { retry = false; setStatus(idle); return }

        setStatus({ phase: 'uploading' })
        const result = await uploadCrossPlatformSnapshot(config, data,{active:()=>!hidden&&!document.hidden&&!disposed})
        setRetry(config,false)
        await latest.current.onUploaded(data.songs.map(song => song.id))
        setStatus({ phase: 'complete', count: result.songs })
        retry = false
      } catch (error) {
        if(config?.url && config.autoUpload)retryDelay=Math.max(1000,setRetry(config,true)-Date.now())
        setStatus({ phase: 'failed', error: error.message || '请检查 WebDAV 配置和网络。' })
      } finally {
        release()
        running.current = false
        if (retry) schedule(retryDelay)
      }
    }

    const onOnline = () => {online=true;schedule(UPLOAD_DELAY)}
    const wake = () => schedule(UPLOAD_DELAY)
    const unsubscribe=window.utaDesktop.onSyncVisibility?.(visible=>{hidden=!visible;wake()})
    document.addEventListener('visibilitychange',wake)
    window.addEventListener('uta:sync-state',wake)
    schedule(UPLOAD_DELAY)
    window.addEventListener('online', onOnline)
    window.addEventListener('uta:desktop-webdav-settings', onOnline)
    return () => {
      disposed = true
      unsubscribe?.()
      document.removeEventListener('visibilitychange',wake)
      window.removeEventListener('uta:sync-state',wake)
      clearTimeout(timer)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('uta:desktop-webdav-settings', onOnline)
    }
  }, [ready, pending])

  return status
}
