<script setup lang="ts">
const props=defineProps<{no:string,label?:boolean}>()
const {relation,bookmark,pending}=useReading()
const {session}=useAccount()
const saved=computed(()=>!!relation(props.no)?.saved)
</script>
<template>
  <button type="button" class="mark" :class="{saved,labeled:label}" :aria-pressed="saved" :aria-label="saved?'取消收藏':'收藏'" :title="saved?'取消收藏':'收藏'" :disabled="!session||pending.includes(no)" @click.stop="bookmark(no)"><Glyph name="bookmark" :size="label?19:17"/>{{ label?(saved?'已收藏':'收藏'):'' }}</button>
</template>
