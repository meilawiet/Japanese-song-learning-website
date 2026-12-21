import { useEffect, useRef, useState } from 'react'
import { StudyTransport } from './studyTransport.js'
import { readStudyResume, resolveStudyResume, saveStudyResume } from './studyResume.js'

// 父层只订阅播放/模式状态；高频进度刷新留给底部播放器，避免反复计算整曲注音。
// 原参数 rate 取全局进度。安卓逐曲倍速单独维护，恢复时不改云端共用的全局字段。
export default function useStudyPlayback({ enabled, song, audioRef, audioUrl, lineId, entry, onSelect, onError }) {
  const [rate, setRate] = useState(1)
  const [restored, setRestored] = useState(null)
  const lastEntry = useRef(null)
  const latest = useRef({ onSelect, onError })
  latest.current = { onSelect, onError }
  // 原父层状态：{ playing: false, busy: false, mode: 'sentence' }；选段变化也需更新歌词区域。
  const [status, setStatus] = useState({ playing: false, busy: false, mode: 'sentence', range: null, rangeAnchorId: null })
  const statusRef = useRef(status)
  const ref = useRef(null)
  if (!ref.current) ref.current = new StudyTransport({
    getAudio: () => audioRef.current,
    onSelect: id => latest.current.onSelect(id),
    onError: error => latest.current.onError(error),
    onStatus: next => {
      if (Object.keys(next).some(key => next[key] !== statusRef.current[key])) { statusRef.current = next; setStatus(next) }
    },
  })
  const transport = ref.current
  const timeline = JSON.stringify(song.lines.map(line => [line.id, line.start]))
  useEffect(() => {
    // 原 transport.configure({ enabled, song, audioUrl })。重来只消费一次，随后音源就绪或编辑时间轴仍按最新记录定位。
    const fromStart = entry !== lastEntry.current && entry?.songId === song.id && entry.fromStart
    const resume = enabled ? resolveStudyResume(song, readStudyResume(song.id), fromStart) : null
    transport.configure({ enabled, song, audioUrl, resume })
    if (enabled) {
      lastEntry.current = entry
      setRate(resume.playbackRate)
      setRestored({ songId: song.id, entry, audioUrl, timeline, lineId: resume.lineId })
    } else setRestored(null)
    if (!enabled) return undefined
    const audio = audioRef.current, tick = window.setInterval(transport.tick, 60)
    const metadata = () => transport.refreshDuration()
    // 浏览器可能延迟派发上一次 pause，先核对媒体当前是否真的暂停。
    // 原 pause 一律停止计时。自然播完时先结算结束状态，再处理普通暂停。
    const paused = () => {
      if (audio?.ended) transport.handleMediaEnd()
      else if (audio?.paused && transport.state.playing) transport.pause()
    }
    const failed = () => { transport.pause(); latest.current.onError('音频无法播放，请检查歌曲文件。') }
    // 系统切到后台时停止跟读，避免锁屏后或回到前台时突然开始下一遍。
    const hidden = () => { if (document.hidden && transport.state.repeat) transport.pause() }
    document.addEventListener('visibilitychange', hidden)
    audio?.addEventListener('loadedmetadata', metadata)
    audio?.addEventListener('pause', paused)
    // 原 ended 走 tick，先收到 pause 时会因已停止而跳过结算。
    audio?.addEventListener('ended', transport.handleMediaEnd)
    audio?.addEventListener('error', failed)
    return () => {
      clearInterval(tick); transport.pause()
      document.removeEventListener('visibilitychange', hidden)
      audio?.removeEventListener('loadedmetadata', metadata); audio?.removeEventListener('pause', paused); audio?.removeEventListener('ended', transport.handleMediaEnd)
      audio?.removeEventListener('error', failed)
    }
  // 原依赖 [enabled, song.id, audioUrl, timeline]，同一首歌重开也需重新暂停定位。
  }, [enabled, song.id, audioUrl, timeline, entry])
  // 原 useEffect(() => { transport.setRate(rate) }, [rate])
  useEffect(() => { if (enabled) transport.setRate(rate) }, [enabled, rate, restored])
  useEffect(() => {
    // 等选句、模式和倍速同批恢复后再写入。跟唱只在切句时更新，不随播放器每次计时写盘。
    if (!enabled || !restored || restored.songId !== song.id || restored.entry !== entry ||
        restored.timeline !== timeline || restored.audioUrl !== audioUrl) return
    saveStudyResume(song, { lineId, mode: status.mode === 'continuous' ? 'sing' : 'sentence', playbackRate: rate })
  }, [enabled, restored, song.id, entry, timeline, audioUrl, lineId, status.mode, rate])
  // 原 return { transport, ...status }
  return { transport, ...status, restored, rate, setRate }
}
