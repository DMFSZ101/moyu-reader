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

createApp(App).mount('#root')
