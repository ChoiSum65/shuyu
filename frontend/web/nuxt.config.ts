export default defineNuxtConfig({
  compatibilityDate: '2026-01-01',
  devtools: {enabled:false},
  ssr: true,
  telemetry: false,
  runtimeConfig: { apiOrigin: 'http://127.0.0.1:18080' },
  typescript: {strict:true},
  css: ['@shuyu/design', '~/assets/main.css', '~/assets/shell.css', '~/assets/auth.css', '~/assets/profile.css', '~/assets/addresses.css', '~/assets/account.css', '~/assets/catalog.css', '~/assets/volumes.css', '~/assets/harbor.css', '~/assets/harbor-mobile.css', '~/assets/flow.css'],
  app: {head:{htmlAttrs:{lang:'zh-CN'},title:'书屿 · 漂流现场'}},
})
