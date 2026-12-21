<script setup lang="ts">
import {type Book,updateTime} from '@shuyu/client-core'
const props=defineProps<{book:Book}>()
const last=computed(()=>props.book.stations.at(-1)!)
const now=useState('serverTime',()=>Date.now())
</script>
<template>
  <button><Face :index="last.readerId?(last.avatar??0):-1"/><span class="hp-event">
    <span class="hp-event-meta"><strong class="ellipsis">{{last.reader}}</strong><span>{{last.city}}</span><time>{{updateTime(book.lastEventAt||last.date,now).replace('更新','')}}</time></span>
    <span class="hp-event-text">{{last.kind==='PUBLISH'?'放出了':last.kind==='RECEIVE'?'接过了':'收到了归还的'}}《{{book.title}}》</span>
  </span></button>
</template>
