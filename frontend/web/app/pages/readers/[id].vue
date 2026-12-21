<script setup lang="ts">
import type { Profile } from '@shuyu/client-core'
definePageMeta({key:r=>r.path})
const id=String(useRoute().params.id)
const {data,error,refresh}=await useFetch<Profile>('/api/v1/readers/'+encodeURIComponent(id),{retry:0})
const missing=computed(()=>error.value?.statusCode===404)
if(import.meta.server && error.value)setResponseStatus(useRequestEvent()!,missing.value?404:503)
useHead({title:()=>data.value?.reader.name?data.value.reader.name+'的主页 · 书屿':'读者主页 · 书屿'})
function visible(){if(!document.hidden)void refresh()}
onMounted(()=>{visible();document.addEventListener('visibilitychange',visible)})
onBeforeUnmount(()=>document.removeEventListener('visibilitychange',visible))
</script>
<template>
  <ReaderPage v-if="data" :profile="data"/>
  <main v-else class="blank"><h1>{{ missing?'找不到这位读者':'暂时无法加载读者主页' }}</h1>
    <NuxtLink v-if="missing" class="pill solid" to="/library">去逛书库</NuxtLink><button v-else @click="refresh()">重试</button>
  </main>
</template>
