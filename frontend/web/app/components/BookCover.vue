<script setup lang="ts">
const props=defineProps<{book:{title:string,author?:string,coverKey?:string|null,photos?:string[],photo?:string|null},large?:boolean}>()
const pos=computed(()=>({camellia:'0%',siddhartha:'50%',ditan:'100%'} as Record<string,string>)[props.book.coverKey??''])
// A shared title gets the same jacket in the preview, shelf and catalog.
const jacket=computed(()=>{
  const title=props.book.title.trim().normalize('NFC')
  if(!title)return 'ivory'
  let seed=0
  for(const c of title)seed=(Math.imul(seed,31)+c.codePointAt(0)!)>>>0
  return ['ivory','pine','clay','mist','indigo'][seed%5]
})
const failed=ref<string[]>([])
const image=computed(()=>{
  const id=props.book.photos?.[0]||props.book.photo
  const remote=props.book.coverKey||''
  const remoteAllowed=/^https:\/\/(covers\.openlibrary\.org|static\d*\.(tanshuapi|showapi)\.com)\//.test(remote)
  return [id?'/api/v1/media/'+id+(props.large?'':'?thumb=true'):'',remoteAllowed?remote:''].find(url=>url&&!failed.value.includes(url))
})
</script>
<template>
  <span class="cover" :class="{illustrated:pos,'lake-cover':!pos}" aria-hidden="true" :data-jacket="!pos&&!image?jacket:undefined" :style="pos?{backgroundPosition:pos+' 0%'}:{}">
    <span v-if="!pos"><strong>{{book.title||'书屿'}}</strong><small>{{book.author||'图书漂流'}}</small></span>
    <img v-if="image" :key="image" :src="image" alt="" referrerpolicy="no-referrer" @error="failed.push(($event.target as HTMLImageElement).getAttribute('src')!)"/>
  </span>
</template>
