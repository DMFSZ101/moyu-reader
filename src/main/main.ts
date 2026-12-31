import { createApp } from 'vue'
import App from './App.vue'
import './theme.css'
import { ICON_SPRITE } from '../shared/icon-sprite'
import { initReaderController } from './readerController'
import { installPluginEvents } from './pluginEvents'
import { startAutoUpdate } from './autoUpdate'

// 图标 sprite（44 个 <symbol>）先注入 DOM，<Icon> 的 <use href="#i-..."> 才能解析
document.body.insertAdjacentHTML('afterbegin', ICON_SPRITE)

initReaderController()
installPluginEvents()
startAutoUpdate()

// 浮玉首帧主题：挂载前同步读 ui/theme 设置到 <html data-theme>，避免深色用户先闪一下浅色
try {
  const savedTheme = (window as any).utools?.dbStorage?.getItem('ui/theme')
  document.documentElement.dataset.theme = savedTheme === 'dark' ? 'dark' : 'light'
} catch {
  document.documentElement.dataset.theme = 'light'
}

createApp(App).mount('#root')
