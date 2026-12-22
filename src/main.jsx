import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import './desktop.css'
import './desktopWorkspaceRefresh.css'
import './desktopThemes.css'
import './desktopFonts.css'
import './desktopStudyDetails.css'
import './singAlongPlayer.css'
if (window.utaDesktop) document.documentElement.classList.add('uta-desktop')
import { loadAiSettingsFromDevice } from './lib/aiSettings'
import { OWNER } from './lib/desktopHistory'
import { recoverDesktopRestore } from './lib/desktopCrossPlatform'
import { recoverInterruptedCloudSongImport } from './lib/desktopCloudSongImport'

function renderApp() { createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

}
if (window.utaDesktop) {
  // Recover before startup can write any learning state.
  async function startDesktop(){
    await recoverInterruptedCloudSongImport()
    await recoverDesktopRestore()
    localStorage.setItem(OWNER,await window.utaDesktop.webDav('owner'))
    await loadAiSettingsFromDevice().catch(()=>{})
    renderApp()
  }
  startDesktop().catch(() => {
    createRoot(document.getElementById('root')).render(
      <main className="cross-platform-recovery" role="alert">
        <h1>同步资料恢复或初始化失败</h1>
        <p>请保留 uta-data 文件夹，检查可用空间和文件权限后重试。恢复完成前不会启动同步。</p>
        <button type="button" onClick={() => window.location.reload()}>重试恢复</button>
      </main>,
    )
  })
} else renderApp()
