<script setup lang="ts">
import type {Inbox} from '@shuyu/client-core'
defineProps<{items:Inbox,busy:boolean}>()
const emit=defineEmits<{ack:[id:string]}>()
</script>
<template>
  <section v-if="items.length" class="changes" aria-label="归还地址变更">
    <div v-if="items.some(m=>m.unread)" class="tx-alert" role="status">
      <strong>原主更新了还书地址，请按最新地址寄回</strong>
      <p v-if="items.some(m=>m.reroute&&m.unread)">如书已寄出，请留意快递改派。</p>
    </div>
    <div v-for="(m,i) in items" :key="m.id" class="version">
      <details>
        <summary>{{flowTime(m.createdAt)}} · {{i===0?'最新地址':'历史地址'}}</summary>
        <p>{{addressText(m.address)}}</p>
      </details>
      <button v-if="m.unread" type="button" :disabled="busy" @click="emit('ack',m.id)">已知悉</button>
      <span v-else><Glyph name="check" :size="14"/>已知悉</span>
    </div>
  </section>
</template>
<style scoped>
.changes{margin:16px 0 0}
.tx-alert{margin:0 0 5px;line-height:1.7}
.version{display:flex;gap:8px;justify-content:space-between;align-items:baseline;padding:9px 0;border-bottom:1px solid var(--line);font-size:13px;color:#54675c}
.version button,.version span{display:inline-flex;align-items:center;gap:4px;flex:none}
.version button{color:#85511a;background:#f9ecd7;border-radius:20px;padding:5px 13px}
.version summary{cursor:pointer;font-variant-numeric:tabular-nums}
.version p{line-height:1.7;overflow-wrap:anywhere;margin-top:8px}
</style>
