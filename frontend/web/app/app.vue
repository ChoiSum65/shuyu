<script setup lang="ts">
import '~/assets/archive.css'
const {session,user,notice,panel,broken,busy,refresh}=useAccount()
const {refreshRelations}=useReading()
const {epoch}=useAccount()
watch(epoch,()=>{
  clearNuxtState('publishDraft')
  clearNuxtState('shelfSource')
  clearNuxtState('packingReminders')
  void refreshRelations()
})
const router=useRouter()
const route=computed(()=>router.currentRoute.value)
const auth=computed(()=>['/login','/register'].includes(route.value.path))
const privatePage=computed(()=>isPrivate(route.value.path))
const hidden=ref(false)
let channel:BroadcastChannel
function guard(){
  if(!session.value || busy.value)return
  if(privatePage.value && !user.value){
    void navigateTo({path:'/login',query:{to:safePath(route.value.fullPath)}},{replace:true})
  }else if(auth.value && user.value && route.value.query.switch!=='1')void navigateTo('/',{replace:true})
}
async function restore(){
  if(document.hidden){ hidden.value=true;return }
  if(!busy.value){await refresh();if(user.value)await refreshRelations()}
  hidden.value=false
}
const archiveVersion=useState('archiveVersion',()=>0)
async function reloadArchive(){
  archiveVersion.value++
  await Promise.all([refreshNuxtData(),restore()])
}
function cached(e:PageTransitionEvent){if(e.persisted)void reloadArchive()}
onMounted(()=>{
  channel=new BroadcastChannel('shuyu-session')
  channel.onmessage=e=>{
    if(e.data==='archive')void reloadArchive()
    else if(!busy.value)void refresh(true)
  }
  window.addEventListener('pageshow',cached)
  document.addEventListener('visibilitychange',restore)
  watch([()=>route.value.fullPath,session,busy],guard)
  watch(()=>route.value.fullPath,()=>{panel.value=''; notice.value=''})
  void refresh()
})
onBeforeUnmount(()=>{
  channel?.close()
  window.removeEventListener('pageshow',cached)
  document.removeEventListener('visibilitychange',restore)
})
</script>
<template>
  <div :class="{'auth-screen':auth}">
    <SiteHeader v-if="!auth"/>
    <main v-if="broken && (privatePage||auth)" class="blank"><button class="pill outline" @click="refresh()">连接失败，重新加载</button></main>
    <main v-else-if="privatePage && !user" class="blank" role="status">正在核对读者身份…</main>
    <div v-show="!((hidden||!user) && privatePage || broken && auth)"><NuxtPage/></div>
    <footer v-if="!auth" class="container"><div><Glyph name="waves"/>书屿 · 图书漂流</div>
      <button @click="panel='guide'">漂流指南</button><a href="#header">回到顶部 <Glyph name="up"/></a>
    </footer>
    <InfoSheet/>
    <aside v-if="notice" class="notice" role="status">{{ notice }}</aside>
  </div>
</template>
