<script setup lang="ts">
const {preferred}=useReading()
const route=useRoute()
const emit=defineEmits<{change:[view:'grid'|'list']}>()
const view=computed(()=>route.query.view==='list'?'list':route.query.view==='grid'?'grid':preferred.value)
onMounted(()=>{if(route.query.view==='list'||route.query.view==='grid')preferred.value=route.query.view})
</script>
<template>
  <button v-for="v in (['grid','list'] as const)" :key="v" class="switch" :aria-pressed="view===v" :aria-label="v==='grid'?'网格视图':'列表视图'" @click="preferred=v;emit('change',v)"><Glyph :name="v" :size="19"/></button>
</template>
