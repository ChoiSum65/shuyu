<script setup lang="ts">
import type {Mine} from '@shuyu/client-core'
defineProps<{mine:Mine,first?:boolean}>()
</script>
<template>
  <div v-if="mine.quota.graceUntil||mine.credits<0||first&&!mine.quota.contributed" class="mx-reminder">
    <div v-if="mine.quota.graceUntil||first&&!mine.quota.contributed">
      <p>{{blockMessage(mine.quota.graceUntil?'PAUSED':'FIRST_BOOK',mine.waiting.length?mine.quota.graceUntil:null)}}</p>
      <NuxtLink class="text-link" to="/publish">放一本书 <Glyph name="arrow" :size="15"/></NuxtLink>
    </div>
    <p v-if="mine.credits<0">{{blockMessage('NEGATIVE')}}</p>
  </div>
</template>
<style scoped>
.mx-reminder{margin:18px 0;background:#fbf2df;color:#80501f;padding:14px 18px;border-radius:12px;font-size:14px;line-height:1.8}
.mx-reminder>div{display:flex;align-items:center;justify-content:space-between;gap:16px}
.mx-reminder a{flex-shrink:0;gap:4px}
.mx-reminder p+p,.mx-reminder div+p{margin-top:8px;color:#ad412c}
</style>
