<script setup lang="ts">
import {received,statusLabel,type Book} from '@shuyu/client-core'
const props=defineProps<{book:Book,mine?:number}>()
const stops=computed(()=>props.book.stations)
const nodes=computed(()=>stops.value.map((s,i)=>({x:7+86*i/Math.max(1,stops.value.length-1),y:[50,35,52,32,46,33,50][i%7]!,city:s.city})))
const line=computed(()=>nodes.value.map(({x,y},i)=>{
  const prior=nodes.value[i-1]
  if(!prior)return 'M'+x+' '+y
  const middle=(x+prior.x)/2
  return 'C'+middle+' '+(prior.y-20)+','+middle+' '+(y+15)+','+x+' '+y
}).join(' '))
const glow=ref(-1),pin=ref(-1)
const strip=ref<HTMLElement>()
async function locate(i:number){
  pin.value=i
  const track=strip.value
  const node=track?.querySelectorAll('button')[i]
  if(node&&track)track.scrollLeft=node.offsetLeft-track.clientWidth/2
  if(stops.value[i]?.kind==='RETURN')i--
  glow.value=-1
  await nextTick()
  glow.value=i
  const target=document.getElementById('stop-'+i)
  target?.focus({preventScroll:true})
  target?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'})
}
defineExpose({locate})
</script>
<template>
  <section id="journal" class="logbook history">
    <div class="log-header"><h2>{{ book.mode==='LOAN'?'借阅':'漂流' }}日志</h2>
      <p>{{trips(book)}}<i/>途经 {{new Set(stops.map(s=>s.city)).size}} 座城市</p>
    </div>
    <div v-if="nodes.length>1" ref="strip" class="journey-scroll">
      <div class="journey-route" :style="{minWidth:(nodes.length-1)*80+85+'px'}">
        <svg class="route-line" viewBox="0 0 100 100" preserveAspectRatio="none" fill="none"><path :d="line" stroke="#397965" stroke-dasharray="5 5" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>
        <button v-for="(point,i) in nodes" :key="i" :aria-pressed="pin===i" :class="{'rc-mine-pin':mine===i}" :style="{left:point.x+'%',top:point.y+'%'}" @click="locate(i)"><span><Glyph v-if="i===nodes.length-1" name="boat" :size="16"/></span><b>{{point.city}}</b></button>
      </div>
    </div>
    <ol class="timeline">
      <template v-for="(s,i) in stops" :key="i">
        <li v-if="s.kind!=='RETURN'" :id="'stop-'+i" tabindex="-1" :class="{highlight:glow===i,'rc-mine':mine===i}">
          <NuxtLink v-if="s.readerId" class="rp-link" :to="'/readers/'+s.readerId" :aria-label="s.reader+'的主页'"><Face :index="s.readerId?(s.avatar||0):-1"/></NuxtLink><Face v-else :index="-1"/>
          <div>
            <div class="log-reader"><strong><NuxtLink v-if="s.readerId" class="rp-link" :to="'/readers/'+s.readerId">{{s.reader}}</NuxtLink><template v-else>某位读者</template></strong><span v-if="mine===i" class="rc-self">我的一站</span><span class="place"><Glyph name="pin" :size="14"/>{{s.city}}</span>
              <span class="log-label">{{i===0?'上架':stops[i+1]?.kind==='RETURN'?'已归还':stops[i+1]?'已读完':statusLabel[book.publicStatus]}}</span>
              <time>{{s.date.replaceAll('-','.')}} — {{stops[i+1]?.date.replaceAll('-','.')||(isLive(book)?'至今':statusLabel[book.publicStatus])}}</time>
            </div>
            <p v-if="i?s.message:book.note">{{i?s.message:book.note}}</p>
            <p v-if="stops[i+1]?.kind==='RETURN'">{{stops[i+1]?.date}} 已归还给 {{stops[i+1]?.reader}} · {{stops[i+1]?.city}}</p>
          </div>
        </li>
      </template>
    </ol>
    <div v-if="!received(book)" class="first-reader"><Glyph name="book" :size="20"/>{{isLive(book)?'等待第一位读者':'尚无后续阅读记录'}}</div>
  </section>
</template>
<style scoped>
.journey-route button.rc-mine-pin span{background:#d47b33}
.journey-route button[aria-pressed=true] span{background:var(--pine);box-shadow:0 0 0 3px #fff,0 0 0 6px #22725744}
.timeline li:focus{outline:none}
</style>
