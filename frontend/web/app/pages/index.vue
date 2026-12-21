<script setup lang="ts">
import {activeStories,type Home,type Selection} from '@shuyu/client-core'
const {user,epoch}=useAccount()
useHead({title:'书屿 · 漂流现场'})
const [live,recent,picks]=await Promise.all([
  useFetch<Home>('/api/v1/home?theme=live',{retry:0}),
  useFetch<Selection>('/api/v1/home/activity',{retry:0}),
  useFetch<Selection>('/api/v1/books/random?size=3',{retry:0})
])
const books=computed(()=>activeStories(live.data.value?.items??[]))
const busy=ref(false)
async function batch(){
  if(busy.value)return
  busy.value=true
  try{
    const old=picks.data.value?.items.map(b=>b.bookNo)??[]
    const {items}=await $fetch<Selection>('/api/v1/books/random?size=6')
    picks.data.value={items:items.sort((a,b)=>Number(old.includes(a.bookNo))-Number(old.includes(b.bookNo))).slice(0,3)}
  }catch{await picks.refresh()}finally{busy.value=false}
}
async function reload(){await Promise.all([live.refresh(),recent.refresh(),picks.refresh()])}
function onVisible(){if(!document.hidden)void reload()}
onMounted(()=>document.addEventListener('visibilitychange',onVisible))
onBeforeUnmount(()=>document.removeEventListener('visibilitychange',onVisible))
</script>
<template>
  <main>
    <ReturnNotice v-if="user" :key="epoch"/>
    <div v-if="live.error.value" class="blank"><h1>暂时无法加载旅程</h1><button class="primary" @click="reload">重新加载</button></div>
    <HarborScene v-else-if="books.length" :books="books" :stats="live.data.value?.stats" :activity="recent.data.value?.items||[]" :picks="picks.data.value?.items||[]" @batch="batch" @reload="reload"/>
    <section v-else class="hp-vacant"><PaperBoat/><h1>暂时没有在漂流的书</h1><p>放出一本读完的书，让它遇见下一位读者。</p>
      <NuxtLink class="pill solid" to="/publish"><Glyph name="plus"/>放一本书</NuxtLink><NuxtLink class="text-link" to="/library">去书库 <Glyph name="arrow"/></NuxtLink>
    </section>
  </main>
</template>
