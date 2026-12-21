<script setup lang="ts">
import type {Mine} from '@shuyu/client-core'
const {api}=useAccount()
const mine=ref<Mine>()
const error=ref(false)
async function load(){
  error.value=false
  try{mine.value=await api<Mine>('me')}catch{error.value=true}
}
watch(useState('archiveVersion',()=>0),()=>void load())
function visible(){if(!document.hidden)void load()}
onMounted(()=>{void load();document.addEventListener('visibilitychange',visible)})
onBeforeUnmount(()=>document.removeEventListener('visibilitychange',visible))
useHead({title:'个人主页 · 书屿'})
</script>
<template>
  <ReaderPage v-if="mine" :profile="mine.profile" :mine="mine" @changed="load"/>
  <main v-else class="blank"><button v-if="error" @click="load">重新加载</button><span v-else>正在加载个人主页…</span></main>
</template>
