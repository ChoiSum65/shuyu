<script setup lang="ts">
import type {Address} from '@shuyu/client-core'
defineProps<{item:Address}>()
</script>
<template>
  <span class="ab-name"><b>{{item.name}}</b><span>{{item.phone}}</span><em v-if="item.primary">默认</em><em v-if="item.tag">{{item.tag}}</em></span>
  <span class="ab-region">{{ [item.province,item.province.startsWith(item.city)?'':item.city,item.district].filter(Boolean).join(' ') }}</span>
  <span class="ab-detail">{{item.detail}}</span>
</template>
