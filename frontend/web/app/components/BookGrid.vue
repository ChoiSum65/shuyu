<script setup lang="ts">
import type {Book} from '@shuyu/client-core'
defineProps<{books:Book[],view?:'grid'|'list'}>()
const {preferred,rememberBook}=useReading()
</script>
<template>
  <div class="book-grid books" :class="view||preferred">
    <article v-for="b in books" :key="b.bookNo" class="card" :style="tint(b)" :data-book="b.bookNo">
      <NuxtLink class="card-open" :to="'/books/'+b.bookNo" @click="rememberBook(b.bookNo)">
        <div class="stage"><BookCover :book="b"/></div>
        <div class="caption">
          <div class="book-title"><h2 :title="b.title">{{ b.title }}</h2><span class="mode" :class="{loan:b.mode==='LOAN'}">{{ b.mode==='DRIFT'?'漂流':'借阅' }}</span></div>
          <div class="byline"><span>{{ b.author }}</span><span class="place"><Glyph name="pin" :size="14"/>{{ b.stations.at(-1)?.city }}</span></div>
          <div class="facts"><VolumeStatus :book="b" personal/><i/><span>{{isLive(b)?b.queueSize+' 人排队':'已结束'}}</span><i/><span>{{trips(b)}}</span></div>
          <ChangedAt class="grid-time" :at="b.updatedAt"/>
        </div>
        <div class="list-note">{{ b.note.trim() || b.synopsis?.trim() }}</div><div class="list-time"><ChangedAt :at="b.updatedAt"/></div>
      </NuxtLink>
      <SaveMark :no="b.bookNo"/>
    </article>
  </div>
</template>
