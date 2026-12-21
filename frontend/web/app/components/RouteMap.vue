<script setup lang="ts">
import type {Book} from '@shuyu/client-core'
const props=defineProps<{book:Book,books:Book[],progress:number,highlight:string,town:string,station:number}>()
const emit=defineEmits<{interacting:[value:boolean],city:[name:string],find:[],pick:[book:Book],stop:[index:number]}>()
type Point=[number,number]
// Illustrative coordinates on the prototype relief. No reader address or device location.
const locations:Record<string,Point>={
  北京:[922,143],天津:[1031,171],大连:[1139,111],长春:[1064,66],哈尔滨:[1124,30],
  青岛:[1187,239],济南:[1038,237],郑州:[868,294],洛阳:[784,316],西安:[667,329],
  成都:[510,452],重庆:[616,496],宜昌:[738,430],武汉:[864,434],合肥:[956,367],
  南京:[1067,364],无锡:[1124,390],苏州:[1166,376],上海:[1236,402],杭州:[1135,473],
  宁波:[1227,462],南昌:[974,521],长沙:[822,545],贵阳:[613,602],昆明:[494,652],
  桂林:[706,630],南宁:[637,712],广州:[820,690],珠海:[830,766],深圳:[908,741],
  厦门:[1064,671],福州:[1150,588]
}
function point(city:string):Point {
  if(locations[city])return locations[city]
  const seed=Array.from(city).reduce((s,c)=>(s*31+c.charCodeAt(0))>>>0,0)
  return [575+seed%560,215+Math.floor(seed/29)%420]
}
const route=computed(()=>props.book.stations.map(s=>s.city))
const legs=computed(()=>route.value.slice(1).flatMap((city,i)=>{
  const start=route.value[i]!
  if(start===city)return []
  const [a,b]=point(start),[x,y]=point(city)
  const cx=(a+x)/2+(y-b)*.23,cy=(b+y)/2-(x-a)*.28
  return [{a,b,x,y,cx,cy,d:'M'+a+' '+b+' Q'+cx+' '+cy+' '+x+' '+y}]
}))
const ship=computed(()=>{
  const v=Math.min(1,props.progress*1.08)*legs.value.length
  const i=Math.min(Math.floor(v),legs.value.length-1)
  const l=legs.value[i]
  if(!l||props.town)return
  const t=v-i,u=1-t
  return {x:u*u*l.a+2*t*u*l.cx+t*t*l.x,y:u*u*l.b+2*t*u*l.cy+t*t*l.y}
})
const active=computed(()=>props.highlight||props.town||route.value[props.station]||route.value.at(-1))
type Rect={x:number,y:number,w:number,h:number}
const field=ref<HTMLDivElement>()
const chart=ref<HTMLDivElement>()
const scale=ref(1),dx=ref(0),dy=ref(0)
const geometry=shallowRef({w:1440,h:800,left:0,top:0,width:1382,height:768,small:false,blocked:[] as Rect[]})
let observer:ResizeObserver
onMounted(()=>{
  const area=field.value!,sheet=chart.value!,world=sheet.parentElement!
  const overlays=area.parentElement!.querySelectorAll<HTMLElement>('.hp-panel,.hp-controls,.hp-modes,.hp-heading')
  observer=new ResizeObserver(()=>{
    const bounds=area.getBoundingClientRect()
    const blocked=Array.from(overlays,el=>{
      const r=el.getBoundingClientRect()
      return {x:r.left-bounds.left,y:r.top-bounds.top-world.offsetTop,w:r.width,h:r.height}
    })
    geometry.value={w:world.clientWidth,h:world.clientHeight,left:sheet.offsetLeft,top:sheet.offsetTop,
      width:sheet.clientWidth,height:sheet.clientHeight,small:matchMedia('(max-width:850px)').matches,blocked}
    pan(dx.value,dy.value)
  })
  for(const el of [world,sheet,...overlays])observer.observe(el)
})
onBeforeUnmount(()=>observer?.disconnect())

// On steep, short return routes the boat sails beside both stops, clearing their dots.
const boatOffset=computed(()=>{
  const {width,height,small}=geometry.value
  const xs=route.value.map(name=>point(name)[0]),ys=route.value.map(name=>point(name)[1])
  const horizontal=(Math.max(...xs)-Math.min(...xs))*width/1860
  const vertical=(Math.max(...ys)-Math.min(...ys))*height/846
  if(horizontal<vertical*.66&&horizontal<45)return {x:small?35:45,y:0}
  return {x:0,y:small?-23:-29}
})
// Work in viewport pixels. The chart scales, but labels and covers stay the same size.
// Reserve the entire voyage once so labels never jump as the boat advances.
const markers=computed(()=>{
  const {w,h,left,top,width,height,small,blocked}=geometry.value
  const used=blocked.slice()
  function project(a:number,b:number){
    return {x:(left+a*width/1860-w/2)*scale.value+w/2+dx.value,
      y:(top+b*height/846-h/2)*scale.value+h/2+dy.value}
  }
  function fits(r:Rect){
    return r.x>=3&&r.y>=3&&r.x+r.w<=w-3&&r.y+r.h<=h-3&&
      !used.some(b=>r.x<b.x+b.w+2&&r.x+r.w+2>b.x&&r.y<b.y+b.h+2&&r.y+r.h+2>b.y)
  }
  const names=new Set([active.value,...route.value,...props.books.flatMap(b=>b.stations.map(s=>s.city))])
  const pins=[...names].filter((n):n is string=>!!n).slice(0,48).map(city=>{
    const [a,b]=point(city),{x,y}=project(a,b)
    const index=route.value.lastIndexOf(city)
    const book=props.books.find(b=>b.stations.at(-1)?.city===city)
    const dest=city===active.value
    const r=dest?13:index>=0?9:4
    const dot={x:x-r,y:y-r,w:2*r,h:2*r}
    if(dest||index>=0)used.push(dot)
    return {x,y,city,index,book,dest,dot,place:{left:a/18.6+'%',top:b/8.46+'%'},label:'',extra:''}
  })
  if(!props.town)for(const l of legs.value){
    const bw=small?40:52,bh=small?30:40
    for(let i=0;i<=24;i++){
      const t=i/24,u=1-t
      const {x,y}=project(u*u*l.a+2*t*u*l.cx+t*t*l.x,u*u*l.b+2*t*u*l.cy+t*t*l.y)
      used.push({x:x+boatOffset.value.x-bw/2,y:y+boatOffset.value.y-bh/2,w:bw,h:bh})
    }
  }
  function reserve(choices:Record<string,Rect>){
    for(const [name,box] of Object.entries(choices)){
      if(fits(box)){used.push(box);return name}
    }
    return ''
  }
  function labelPin(m:typeof pins[number]){
    const {x,y,dest}=m
    const a=Math.min(8,m.city.length)*(small?13:16)+(dest?(small?20:26):2)
    const b=dest?(small?27:32):20,d=dest?20:13
    m.label=reserve({
      [dest?'lab-below':'lab-b']:{x:x-a/2,y:y+d,w:a,h:b},
      'lab-l':{x:x-d-a,y:y-b/2,w:a,h:b},
      'lab-r':{x:x+d,y:y-b/2,w:a,h:b},
      [dest?'lab-above':'lab-a']:{x:x-a/2,y:y-d-b,w:a,h:b},
      'lab-high':{x:x-a/2,y:y-(small?42:61)-b,w:a,h:b},
      'lab-low':{x:x-a/2,y:y+(small?42:54),w:a,h:b}
    })
  }
  for(const m of pins)if(m.index>=0||m.dest)labelPin(m)
  const visible=pins.filter(m=>{
    if(m.index>=0||m.dest)return true
    if(!fits(m.dot))return false
    used.push(m.dot)
    return true
  })
  for(const m of visible){
    const {x,y}=m
    if(m.index>=0){
      const s=small?27:36
      m.extra=reserve({
        face:{x:x-s/2,y:y-20-s,w:s,h:s+4},
        elevated:{x:x-s/2,y:y-(small?45:57)-s,w:s,h:s+4}
      })
    }else if(m.book){
      const a=small?32:44,b=small?44:60
      m.extra=reserve({
        normal:{x:x-a/2,y:y-b-16,w:a,h:b},
        inverted:{x:x-a/2,y:y+16,w:a,h:b},
        alongside:{x:x+14,y:y-b/2,w:a,h:b},
        west:{x:x-14-a,y:y-b/2,w:a,h:b}
      })
    }
  }
  // A nearby book is an entry point. Its optional caption uses the remaining space.
  for(const m of visible)if(m.index<0&&!m.dest&&m.book)labelPin(m)
  return visible
})
const hint=ref<{title:string,detail:string,x:number,y:number}>()
let timer:ReturnType<typeof setTimeout>
function hide(){
  clearTimeout(timer)
  hint.value=undefined
}
function inspect(e:PointerEvent|FocusEvent){
  if('pointerType' in e&&e.pointerType==='touch')return
  const el=(e.target as HTMLElement).closest<HTMLElement>('[data-hint]')
  if(!el||el.contains(e.relatedTarget as Node)||pointers.size)return
  hide()
  timer=setTimeout(()=>{
    if(!field.value||!el.isConnected)return
    const rect=el.getBoundingClientRect(),area=field.value.getBoundingClientRect()
    hint.value={title:el.dataset.hint||'',detail:el.dataset.desc||'',
      x:Math.max(10,Math.min(area.width-228,rect.x-area.x-83)),
      y:Math.max(5,rect.y-area.y-122)}
  },e.type==='focusin'?0:300)
}
onBeforeUnmount(hide)
const pointers=new Map<number,Point>()
let distance=0,moved=false
function pan(x:number,y:number){
  const limit=(d:number,size:number)=>Math.max(-size*(scale.value-1)/2,Math.min(d,size*(scale.value-1)/2))
  dx.value=limit(x,field.value!.clientWidth)
  dy.value=limit(y,field.value!.clientHeight)
}
function zoom(z:number){
  scale.value=Math.min(2.8,Math.max(1,z))
  pan(dx.value,dy.value)
}
function down(e:PointerEvent){
  hide()
  if((e.target as Element).closest('.hp-controls'))return
  if(!pointers.size){
    moved=false
    emit('interacting',true)
  }
  pointers.set(e.pointerId,[e.clientX,e.clientY])
  distance=0
}
function release(e:PointerEvent|Event){
  if(!pointers.size)return
  if('pointerId' in e)pointers.delete(e.pointerId as number)
  else pointers.clear()
  distance=0
  if(!pointers.size)emit('interacting',false)
}
onMounted(()=>{
  window.addEventListener('pointerup',release,true)
  window.addEventListener('pointercancel',release,true)
  window.addEventListener('blur',release)
})
onBeforeUnmount(()=>{
  window.removeEventListener('pointerup',release,true)
  window.removeEventListener('pointercancel',release,true)
  window.removeEventListener('blur',release)
})
function move(e:PointerEvent){
  const prev=pointers.get(e.pointerId)
  if(!prev)return
  const x=e.clientX-prev[0],y=e.clientY-prev[1]
  if(pointers.size===1&&(scale.value===1||!moved&&Math.hypot(x,y)<5))return
  moved=true
  field.value?.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId,[e.clientX,e.clientY])
  const [a,b]=[...pointers.values()]
  if(a&&b){
    const d=Math.hypot(a[0]-b[0],a[1]-b[1])
    if(distance)zoom(scale.value*d/distance)
    distance=d
  }else pan(dx.value+x,dy.value+y)
}
watch(()=>[props.town,props.book.bookNo],()=>{hide();zoom(1)})
</script>
<template>
  <div ref="field" class="hp-field" :class="{movable:scale>1}" role="region" aria-label="书籍在各城市间的漂流路线示意图"
    @pointerdown="down" @pointermove="move"
    @dblclick.self="zoom(scale>1?1:1.5)">
    <div class="hp-world" @pointerover="inspect" @pointerout="hide" @focusin="inspect" @focusout="hide" :style="{transform:'translate('+dx+'px,'+dy+'px) scale('+scale+')','--pinScale':1/scale}"
      @click.capture="e=>{if(moved&&e.detail){e.stopPropagation();moved=false}}" @dblclick.self="zoom(scale>1?1:1.5)">
      <div ref="chart" class="sea-chart" @dblclick.self="zoom(scale>1?1:1.5)">
        <svg class="hp-routes" viewBox="0 0 1860 846" preserveAspectRatio="none" role="img" :aria-label="route.join(' → ')">
          <g v-for="(leg,i) in legs" :key="i"><path class="hp-line-base" :d="leg.d"/><path class="hp-line-active" :d="leg.d"/></g>
        </svg>
        <div v-if="ship" class="map-object hp-boat boat" :style="{left:ship.x/18.6+'%',top:ship.y/8.46+'%'}"><PaperBoat width="49" :style="{left:boatOffset.x+'px',top:boatOffset.y+'px'}"/></div>
        <template v-for="m in markers" :key="m.city">
          <button class="map-object hp-town" :class="{major:m.index>=0,stop:m.index>=0,dest:m.dest,balloon:m.dest,'dot-only':m.index<0,'reading-here':m.city===highlight}"
            :style="m.place" :aria-label="m.city+'城市书单'" :data-hint="m.city" data-desc="查看城市书单" @click="emit('city',m.city)">
            <i/><b v-if="m.label" :class="m.label">{{m.city}}</b>
          </button>
          <button v-if="m.index>=0&&m.extra" class="map-object hp-face" :class="m.extra" :data-hint="book.stations[m.index]!.reader" :data-desc="m.city+' · '+book.stations[m.index]!.date" :style="m.place" :aria-label="m.city+'读者足迹'" @click="emit('stop',m.index)">
            <Face :index="book.stations[m.index]!.readerId?(book.stations[m.index]!.avatar??0):-1"/>
          </button>
          <button v-else-if="m.book&&m.extra" class="map-object hp-mini" :class="m.extra" :style="m.place" :data-hint="m.book.title" :data-desc="m.book.author+' · '+m.city" @click="emit('pick',m.book)">
            <BookCover :book="m.book"/><span class="sr-only">{{m.book.title}}</span>
          </button>
        </template>
      </div>
    </div>
    <div v-if="hint" class="hp-hint" :style="{left:hint.x+'px',top:hint.y+'px'}"><b>{{hint.title}}</b><p>{{hint.detail}}</p></div>
    <div class="hp-controls">
      <button class="hp-find" aria-label="选择城市" @click="emit('find')"><Glyph name="target" :size="20"/><span>找城市</span></button>
      <div class="hp-lenses"><button aria-label="放大地图" :disabled="scale>=2.8" @click="zoom(scale*1.4)"><Glyph name="plus"/></button>
        <button aria-label="缩小地图" :disabled="scale<=1" @click="zoom(scale/1.4)"><Glyph name="minus"/></button>
        <button aria-label="全景地图" @click="zoom(1)"><Glyph name="expand" :size="16"/></button></div>
    </div>
  </div>
</template>
<style scoped>
.hp-world{transform-origin:center}
.sea-chart{position:absolute;inset:0 4% 4% 0;--miniH:52px;--tilt:-7deg}
.hp-face :deep(.avatar){width:34px;height:34px}
.hp-mini .sr-only{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
.hp-boat{width:48px;line-height:0}
.hp-boat svg{display:block;position:relative}
.hp-town .lab-high{bottom:calc(100% + 48px)}
.hp-town:not(.balloon) :is(.lab-high,.lab-low):after{content:"";position:absolute;left:50%;height:30px;border-left:1px dotted #476c5780}
.hp-town .lab-high:after{top:100%}
.hp-town .lab-low:after{bottom:100%}
.hp-town .lab-low{top:calc(100% + 41px)}
.hp-face.elevated :deep(.avatar){bottom:57px}
.hp-face.elevated:after{bottom:53px}
.hp-town.balloon .lab-below:after{top:auto;bottom:100%;transform:translateX(-50%) rotate(180deg)}
.hp-town b{white-space:nowrap;max-width:11em;overflow-wrap:normal}
.hp-town.balloon .lab-l{right:calc(100% + 7px)}
.hp-town.balloon .lab-r{left:calc(100% + 7px)}
.hp-town.balloon :is(.lab-l,.lab-r,.lab-high,.lab-low):after{display:none}
.hp-mini.west :deep(.cover){right:17px;bottom:calc(var(--miniH)*-.5)}
@media(min-width:851px) and (max-width:1100px){.sea-chart{right:12%;bottom:9%}}
@media(max-width:850px){
  .hp-world{top:108px}
  .hp-town .lab-high{bottom:calc(100% + 29px)}
  .hp-town .lab-low{top:calc(100% + 29px)}
  .hp-face.elevated :deep(.avatar){bottom:45px}
  .hp-face.elevated:after{bottom:41px}
  .hp-field{touch-action:none}
  .sea-chart{inset:12% -29% 14% -19%;--miniH:37px}
  .hp-face :deep(.avatar){width:25px;height:25px}
  .hp-boat{width:37px}
}
</style>
