import { createApp } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import UploadView from './views/UploadView.vue'
import JobView from './views/JobView.vue'
import { apolloProvider } from './apollo'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: UploadView },
    { path: '/job/:id', component: JobView, props: true }
  ]
})

const app = createApp(App)
app.use(router)
app.use(apolloProvider)
app.mount('#app')
