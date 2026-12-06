import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import './desktop.css'
import './desktopWorkspaceRefresh.css'
import './desktopThemes.css'
import './desktopFonts.css'
import './singAlongPlayer.css'
if (window.utaDesktop) document.documentElement.classList.add('uta-desktop')
import { loadAiSettingsFromDevice } from './lib/aiSettings'
import { recoverInterruptedCloudSongImport } from './lib/desktopCloudSongImport'

function renderApp() { createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

}
if (window.utaDesktop) {
  // Recover before startup can write any learning state.
  recoverInterruptedCloudSongImport().then(() => loadAiSettingsFromDevice().catch(() => {})).then(renderApp).catch(() => {
    createRoot(document.getElementById('root')).render(
      <main className="cross-platform-recovery" role="alert">
        <h1>新歌导入恢复失败</h1>
        <p>请检查磁盘可用空间，再重试恢复。恢复记录保存在本机数据目录的 uta-data/profile 中。</p>
        <button type="button" onClick={() => window.location.reload()}>重试恢复</button>
      </main>,
    )
  })
} else renderApp()
