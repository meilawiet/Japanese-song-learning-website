// 安卓2.0界面整合，旧实现注释对照见android-ui/legacy。
import {Capacitor} from '@capacitor/core'
// 正式安卓启用新界面；不执行Demo资料迁移。
if(Capacitor.isNativePlatform())document.documentElement.classList.add('uta-full-demo','uta-refined','uta-image-gestures')
// 兼容补丁先于 App 及所有业务模块执行，避免启动时调用缺失方法直接白屏。
import './lib/webviewCompatibility.js'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import {StartupBoundary,StartupReady} from './components/StartupBoundary'
import App from './App'
import './styles.css'
import './android-ui/full-demo.css'
import './android-ui/refined.css'
import './android-ui/secondary.css'
import './android-ui/gestures.css'
import './android-ui/regressions.css'
// 平板横屏样式放在现有安卓界面之后，便于试用和回收。
import './android-ui/tablet-landscape.css'
// 安卓播放器跟读控件使用原有主题，并沿用横屏的播放器尺寸。
import './android-ui/study-repeat.css'
// 紧凑歌曲库和选歌页共用同一布局。
import './android-ui/song-library.css'

import {resumeCloudRecovery} from './lib/cloudData.js'

// 旧 createRoot(document.getElementById('root')).render(...) 立即读取资料。
// 在 React 初始化和自动上传前完成上次中断的导入回滚，失败时保留恢复点。
const root=createRoot(document.getElementById('root'))
async function start(){
  if(Capacitor.isNativePlatform()){
    try{await resumeCloudRecovery()}
    catch{
      window.utaStartup?.ready()
      root.render(<main role="alert" style={{padding:28}}>
        <h2>需要恢复本机资料</h2><p>请检查可用空间后重试。请勿清除应用数据。</p>
        <button onClick={()=>window.location.reload()}>重新恢复</button>
      </main>)
      return
    }
  }
  root.render(
    <StrictMode>
      {/* 原根节点：<App />；错误边界展示静态重试页，不重置用户资料。 */}
      <StartupBoundary><App /><StartupReady /></StartupBoundary>
    </StrictMode>,
  )
}

start()
// 我的与云备份使用独立作用域。
import './android-ui/mine.css'

// 云同步独立布局复用安卓全局主题变量。
import './android-ui/cloud.css'
