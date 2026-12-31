import { createApp } from 'vue'
import App from './App.vue'
import './theme.css'
import { ICON_SPRITE } from '../shared/icon-sprite'
import { initReaderController } from './readerController'
import { installPluginEvents } from './pluginEvents'
import { startAutoUpdate } from './autoUpdate'
import { readEffectiveTheme } from './theme'

// 图标 sprite（44 个 <symbol>）先注入 DOM，<Icon> 的 <use href="#i-..."> 才能解析
document.body.insertAdjacentHTML('afterbegin', ICON_SPRITE)

initReaderController()
installPluginEvents()
startAutoUpdate()

// 浮玉首帧主题：挂载前同步读 ui/theme（system/light/dark）的有效主题到 <html data-theme>，避免深色用户先闪一下浅色
try {
  document.documentElement.dataset.theme = readEffectiveTheme()
} catch {
  document.documentElement.dataset.theme = 'light'
}

createApp(App).mount('#root')
