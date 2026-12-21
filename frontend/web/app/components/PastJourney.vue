<script setup lang="ts">
import {statusLabel,type Book,type Past} from '@shuyu/client-core'
const props=defineProps<{book:Book,trail:Past}>()
const emit=defineEmits<{seen:[],open:[mine:boolean]}>()
const stops=computed(()=>props.book.stations.slice(props.trail.mine-1))
const index=ref(stops.value.length-1)
const stop=computed(()=>stops.value[index.value]!)
const count=computed(()=>{
  const received=stops.value.slice(1).filter(s=>s.kind==='RECEIVE')
  return new Set(received.filter(s=>s.readerId).map(s=>s.readerId)).size+received.filter(s=>!s.readerId).length
})
const points=computed(()=>stops.value.map((s,i,all)=>({
  ...s,x:100*i/(all.length-1),y:all.length===2?(i?34:54):[48,30,55,33,50,29,47][i%7]!
})))
const path=computed(()=>points.value.map((p,i,all)=>{
  const prev=all[i-1]
  if(!prev)return 'M0 '+p.y
  const arch=i%2?-11:9,dx=p.x-prev.x
  return 'C'+(prev.x+dx/3)+' '+(prev.y+arch)+' '+(p.x-dx/3)+' '+(p.y+arch)+' '+p.x+' '+p.y
}).join(' '))
const ship=computed(()=>{
  const pts=points.value
  return {left:100-50/(pts.length-1)+'%',top:(pts.at(-1)!.y+pts.at(-2)!.y)/2+(pts.length%2?6.75:-8.25)+'%'}
})
const track=ref<HTMLElement>()
const left=ref(false),right=ref(false)
function scroll(){
  const el=track.value!
  left.value=el.scrollLeft>2
  right.value=el.scrollWidth-el.clientWidth-el.scrollLeft>2
}
function slide(n:number){
  const el=track.value!
  el.scrollBy({left:n*el.clientWidth*.7,behavior:'smooth'})
}
function center(instant=false){
  const el=track.value!
  const item=el.querySelector('[aria-pressed=true]')?.getBoundingClientRect()
  if(item)el.scrollBy({left:item.left+item.width/2-el.getBoundingClientRect().left-el.clientWidth/2,behavior:instant||matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  scroll()
}
let observer:ResizeObserver
onMounted(()=>{
  observer=new ResizeObserver(()=>{if(track.value)center(true)})
  observer.observe(track.value!)
})
onBeforeUnmount(()=>observer?.disconnect())
async function select(i:number){
  index.value=i
  if(i===points.value.length-1&&props.trail.unseen)emit('seen')
  await nextTick()
  center()
}
const caption=computed(()=>{
  if(stop.value.message)return stop.value.message
  if(stop.value.kind==='RETURN')return '图书已归还给放书人。'
  if(index.value===0)return '你在'+stop.value.city+'接过这本书，后来又将它传了下去。'
  if(index.value===points.value.length-1&&props.book.publicStatus==='DRIFT_READY')return '这本书正在'+stop.value.city+'等待下一位读者。'
  return (stop.value.reader||'某位读者')+'在'+stop.value.city+'接过了这本书。'
})
</script>
<template>
  <article v-if="points.length>1" class="rc-card" :aria-label="'《'+book.title+'》的后续旅程'">
    <div class="rc-land">
      <a :href="'/books/'+book.bookNo+'?history=top'" class="rc-title" @click.prevent="emit('open',false)">
        <BookCover :book="book"/><div>
          <div class="rc-name"><h2>{{book.title}}</h2><span class="mode" :class="{loan:book.mode==='LOAN'}">{{book.mode==='LOAN'?'借阅':'漂流'}}</span></div>
          <div class="rc-author">{{book.author}}</div>
          <div class="rc-at"><Glyph name="pin" :size="15"/>{{stops[0]!.date.replaceAll('-','.')}} 在{{stops[0]!.city}}接过{{book.mode==='LOAN'?' · 已归还':''}}</div>
          <p v-if="count"><span>离开你之后，</span>又有 <strong>{{count}}</strong> 位读者接过它。</p>
          <p v-else>你和它一起度过了 <strong>{{trail.days}}</strong> 天。</p>
        </div>
      </a>
      <div class="rc-map">
        <div ref="track" class="rc-scroll" @scroll="scroll"><div class="rc-path" :style="{'--legs':points.length-1}">
          <svg class="rc-lineart" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path :d="path" vector-effect="non-scaling-stroke" fill="none" stroke-linecap="round" stroke="#3f7765" stroke-width="1.8" stroke-dasharray="4 6"/>
          </svg>
          <span class="rc-boat" :style="ship"><PaperBoat width="33"/></span>
          <button v-for="(p,i) in points" :key="i" class="rc-stop" :style="{left:p.x+'%',top:p.y+'%'}" :aria-pressed="index===i"
            :aria-label="'查看'+(p.reader||'某位读者')+'在'+p.city+'的记录'" @click="select(i)">
            <Face :index="p.readerId?(p.avatar||0):-1" style="--av:38px"/><b>{{p.city}}<em v-if="!i">我</em><em v-else-if="p.kind==='RETURN'">归还</em></b>
          </button>
        </div></div>
        <button v-show="left" class="rc-slide" aria-label="查看前面的站点" @click="slide(-1)"><Glyph name="left"/></button>
        <button v-show="right" class="rc-slide" aria-label="查看后面的站点" @click="slide(1)"><Glyph name="right"/></button>
      </div>
      <div v-if="trail.unseen" class="rc-new"><i class="rc-dot"/>{{trail.updateLabel}}</div>
    </div>
    <div class="rc-tail">
      <div class="rc-news" aria-live="polite"><div class="rc-by"><Face :index="stop.readerId?(stop.avatar||0):-1" style="--av:38px"/><div>
        <div class="rc-line"><strong>{{stop.reader||'某位读者'}}</strong> · {{stop.city}}</div>
        <small>{{index===0?'我的一站':index===points.length-1?statusLabel[book.publicStatus]:stop.kind==='RETURN'?'归还原主':'接过图书'}} · {{stop.date.replaceAll('-','.')}}</small>
      </div></div><p class="rc-quote" :title="caption">{{caption}}</p></div>
      <button class="pill solid" @click="emit('open',true)">查看后续旅程 <Glyph name="arrow" :size="17"/></button>
    </div>
  </article>
</template>
