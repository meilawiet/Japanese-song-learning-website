import { useEffect, useRef, useState } from 'react'
import { tryStartDesktopWebDavOperation, uploadCrossPlatformSnapshot } from './desktopCrossPlatform.js'

const UPLOAD_DELAY = 5000
const RETRY_DELAY = 60000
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
    let retry = true

    function schedule(delay) {
      if (disposed) return
      clearTimeout(timer)
      timer = setTimeout(attempt, delay)
    }

    async function attempt() {
      if (disposed || !latest.current.ready) return
      if (running.current) { schedule(UPLOAD_DELAY); return }

      const release = tryStartDesktopWebDavOperation()
      if (!release) { schedule(UPLOAD_DELAY); return }
      running.current = true
      retry = true
      setStatus({ phase: 'checking' })
      try {
        const config = await window.utaDesktop.webDav('load')
        if (disposed || !latest.current.ready) { setStatus(idle); return }
        if (!config.autoUpload || !config.url || !config.username || !config.password) {
          retry = false
          setStatus(idle)
          return
        }
        const recovery = await window.utaDesktop.webDav('recoveryStatus')
        if (recovery || disposed || !latest.current.ready) { setStatus(idle); return }
        const data = await latest.current.collect()
        if (disposed || !latest.current.ready) { setStatus(idle); return }
        if (!data.songs.length) { retry = false; setStatus(idle); return }

        setStatus({ phase: 'uploading' })
        const result = await uploadCrossPlatformSnapshot(config, data)
        await latest.current.onUploaded(data.songs.map(song => song.id))
        setStatus({ phase: 'complete', count: result.songs })
        retry = false
      } catch (error) {
        setStatus({ phase: 'failed', error: error.message || '请检查 WebDAV 配置和网络。' })
      } finally {
        release()
        running.current = false
        if (retry) schedule(RETRY_DELAY)
      }
    }

    const onOnline = () => schedule(UPLOAD_DELAY)
    schedule(UPLOAD_DELAY)
    window.addEventListener('online', onOnline)
    window.addEventListener('uta:desktop-webdav-settings', onOnline)
    return () => {
      disposed = true
      clearTimeout(timer)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('uta:desktop-webdav-settings', onOnline)
    }
  }, [ready, pending])

  return status
}
