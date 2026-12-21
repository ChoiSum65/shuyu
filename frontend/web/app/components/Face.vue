<script setup lang="ts">
defineProps<{index:number}>()
</script>
<template><span v-if="index<0" class="avatar mx-anon" aria-hidden="true"><Glyph name="anonymous"/></span><span v-else class="avatar" aria-hidden="true" :style="{backgroundPosition:(index%4*100/3)+'% '+(Math.floor(index/4)*100/3)+'%'}"/></template>
