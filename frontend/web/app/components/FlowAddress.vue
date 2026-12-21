<script setup lang="ts">
import type {Snapshot} from '@shuyu/client-core'
defineProps<{label:string,item?:Snapshot|null,choose?:boolean,disabled?:boolean}>()
const emit=defineEmits<{open:[]}>()
</script>
<template>
  <div class="tx-address">
    <div><Glyph name="pin" :size="16"/><b>{{label}}</b>
      <button v-if="choose" type="button" class="text-link" :aria-label="item?'更换地址':label==='归还地址'?'新增地址':'选择收件地址'" :disabled="disabled" @click="emit('open')">{{item?'更换地址':'新增地址'}}</button>
    </div>
    <div v-if="item" class="ab-card flow-place">
      <strong>{{item.name}}　{{item.phone}}</strong>
      <p>{{[item.province,item.province.startsWith(item.city)?'':item.city,item.district,item.detail].filter(Boolean).join(' ')}}</p>
    </div>
    <p v-else>请先选择{{label.includes('归还')?'归还':'收件'}}地址</p>
  </div>
</template>
<style scoped>
.tx-address>.flow-place{display:block;border:none;background:none;border-radius:0;padding:0;margin:0;color:var(--ink)}
</style>
