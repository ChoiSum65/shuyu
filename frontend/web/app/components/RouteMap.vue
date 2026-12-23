<script setup lang="ts">
import {drawCeladon, buildRouteLegs, cityCoordinate, fitMap, MAP_WORLD_HEIGHT, MAP_WORLD_WIDTH, type Book, type MapPoint} from '@shuyu/client-core'
const props=defineProps<{book:Book,books:Book[],frameCities?:readonly string[],clock:{value:number},highlight:string,town:string,station:number}>()
const emit=defineEmits<{interacting:[value:boolean],city:[name:string],find:[],pick:[book:Book],stop:[index:number]}>()
const route=computed(()=>props.book.stations.map(s=>s.city))
const points=computed(()=>route.value.map(cityCoordinate).filter((p):p is MapPoint=>!!p))
const legs=computed(()=>buildRouteLegs(props.book.stations))
const paths=computed(()=>legs.value.map(l=>'M'+l.x1+' '+l.y1+' Q'+l.cx+' '+l.cy+' '+l.x2+' '+l.y2))
const active=computed(()=>props.highlight||props.town||route.value[props.station]||route.value.at(-1))
type Rect={x:number,y:number,w:number,h:number}
const field=ref<HTMLDivElement>()
const coast=ref<HTMLCanvasElement>()
const scale=ref(1),dx=ref(0),dy=ref(0),overview=ref(false)
const viewport=shallowRef({w:1440,h:800,small:false,blocked:[] as Rect[],right:990,top:0})
let observer:ResizeObserver
onMounted(()=>{
  const area=field.value!,world=area.querySelector<HTMLElement>('.hp-world')!
  const overlays=area.parentElement!.querySelectorAll<HTMLElement>('.hp-panel,.hp-controls,.hp-modes,.hp-heading')
  observer=new ResizeObserver(()=>{
    const bounds=world.getBoundingClientRect()
    const small=matchMedia('(max-width:850px)').matches
    let right=bounds.width,top=0
    const blocked=Array.from(overlays,el=>{
      const r=el.getBoundingClientRect()
      if(el.matches(small?'.hp-controls':'.hp-panel'))right=r.left-bounds.left
      if(small&&el.matches('.hp-modes'))top=Math.max(0,r.bottom-bounds.top)
      return {x:r.left-bounds.left,y:r.top-bounds.top,w:r.width,h:r.height}
    })
    viewport.value={w:bounds.width,h:bounds.height,small,blocked,right,top}
    pan(dx.value,dy.value)
  })
  for(const el of [world,...overlays])observer.observe(el)
})
onBeforeUnmount(()=>observer?.disconnect())

const geometry=computed(()=>{
  const {w,h,small,blocked,right,top}=viewport.value
  const start=small?0:Math.min(w*.26,right*.38)
  const bottom=h-(small?18:100)
  const focus=props.town?[props.town]:(props.frameCities??route.value)
  const fit=overview.value
    ?fitMap([],right-start-16,bottom-top-8)
    :fitMap(focus,right-start-(small?64:104),bottom-top-(small?84:128))
  const k=fit.scale*scale.value
  const width=k*MAP_WORLD_WIDTH,height=k*MAP_WORLD_HEIGHT
  const left=(start+right)/2-fit.cx*k+dx.value
  const y=(top+bottom)/2-fit.cy*k+dy.value
  return {w,h,small,blocked,width,height,left,top:y,k}
})
// Rasterize only the visible viewport, at native screen resolution, when the camera moves.
function paintCoast(){
  const canvas=coast.value
  const ctx=canvas?.getContext('2d')
  if(!canvas||!ctx)return
  const {w,h,left,top,width,height,k}=geometry.value
  if(!w||!h)return
  const ratio=window.devicePixelRatio||1
  const pw=Math.round(w*ratio),ph=Math.round(h*ratio)
  if(canvas.width!==pw)canvas.width=pw
  if(canvas.height!==ph)canvas.height=ph
  ctx.setTransform(pw/w,0,0,ph/h,0,0)
  ctx.clearRect(0,0,w,h)
  ctx.save()
  ctx.beginPath()
  ctx.rect(left,top,width,height)
  ctx.clip()
  drawCeladon(ctx,w,h,{scale:k,offsetX:left,offsetY:top})
  ctx.restore()
}
watch([()=>geometry.value.w,()=>geometry.value.h,()=>geometry.value.left,
  ()=>geometry.value.top,()=>geometry.value.k],paintCoast,{flush:'post'})
onMounted(paintCoast)
onMounted(()=>window.addEventListener('resize',paintCoast))
onBeforeUnmount(()=>window.removeEventListener('resize',paintCoast))
const chartStyle=computed(()=>{
  const {left,top,width,height}=geometry.value
  return {left:left+'px',top:top+'px',width:width+'px',height:height+'px'}
})
function place(x:number,y:number){
  return {left:x/MAP_WORLD_WIDTH*100+'%',top:y/MAP_WORLD_HEIGHT*100+'%'}
}

// On steep, short return routes the boat sails beside both stops, clearing their dots.
const boatOffset=computed(()=>{
  const {k,small}=geometry.value
  const xs=points.value.map(p=>p[0]),ys=points.value.map(p=>p[1])
  const horizontal=(Math.max(...xs)-Math.min(...xs))*k
  const vertical=(Math.max(...ys)-Math.min(...ys))*k
  if(horizontal<vertical*.66&&horizontal<45)return {x:small?35:45,y:0}
  return {x:0,y:small?-23:-29}
})
// Work in viewport pixels. The chart scales, but labels and covers stay the same size.
// Reserve the entire voyage once so labels never jump as the boat advances.
const markers=computed(()=>{
  const {w,h,left,top,k,small,blocked}=geometry.value
  const used=blocked.slice()
  function project(a:number,b:number){
    return {x:left+a*k,y:top+b*k}
  }
  function fits(r:Rect){
    return r.x>=3&&r.y>=3&&r.x+r.w<=w-3&&r.y+r.h<=h-3&&
      !used.some(b=>r.x<b.x+b.w+2&&r.x+r.w+2>b.x&&r.y<b.y+b.h+2&&r.y+r.h+2>b.y)
  }
  const names=new Set([active.value,...route.value])
  for(const b of props.books)for(const s of b.stations)if(names.size<48&&cityCoordinate(s.city))names.add(s.city)
  const pins=[...names].filter((n):n is string=>!!n&&!!cityCoordinate(n)).map(city=>{
    const [a,b]=cityCoordinate(city)!,{x,y}=project(a,b)
    const index=route.value.lastIndexOf(city)
    const book=props.books.find(b=>b.stations.at(-1)?.city===city)
    const dest=city===active.value
    const r=dest?13:index>=0?9:4
    const dot={x:x-r,y:y-r,w:2*r,h:2*r}
    if(dest||index>=0)used.push(dot)
    return {x,y,city,index,book,dest,dot,place:place(a,b),label:'',extra:''}
  })
  if(!props.town&&points.value.length===route.value.length)for(const l of legs.value){
    const bw=small?40:52,bh=small?30:40
    for(let i=0;i<=24;i++){
      const t=i/24,u=1-t
      const {x,y}=project(u*u*l.x1+2*t*u*l.cx+t*t*l.x2,u*u*l.y1+2*t*u*l.cy+t*t*l.y2)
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
    const a=m.city.length*(small?13:16)+(dest?(small?20:26):2)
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
const pointers=new Map<number,MapPoint>()
let distance=0,moved=false
function pan(x:number,y:number){
  const limit=(d:number,size:number)=>Math.max(-size*(scale.value-1)/2,Math.min(d,size*(scale.value-1)/2))
  dx.value=limit(x,field.value!.clientWidth)
  dy.value=limit(y,field.value!.clientHeight)
}
function reset(full=false){
  overview.value=full
  zoom(1)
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
watch(()=>props.book.bookNo,hide)
watch([()=>props.town,()=>props.frameCities],()=>{hide();reset()})
</script>
<template>
  <div ref="field" class="hp-field" :class="{movable:scale>1}" role="region" aria-label="书籍在各城市间的漂流路线示意图"
    @pointerdown="down" @pointermove="move"
    @dblclick.self="zoom(scale>1?1:1.5)">
    <div class="hp-world" @pointerover="inspect" @pointerout="hide" @focusin="inspect" @focusout="hide"
      @click.capture="e=>{if(moved&&e.detail){e.stopPropagation();moved=false}}" @dblclick.self="zoom(scale>1?1:1.5)">
      <canvas ref="coast" class="hp-coast" aria-hidden="true"/>
      <div class="sea-chart" :style="chartStyle" @dblclick.self="zoom(scale>1?1:1.5)">
        <svg class="hp-routes" :viewBox="'0 0 '+MAP_WORLD_WIDTH+' '+MAP_WORLD_HEIGHT" preserveAspectRatio="none" role="img" :aria-label="route.join(' → ')">
          <g v-for="(path,i) in paths" :key="i"><path class="hp-line-base" :d="path"/><path class="hp-line-active" :d="path"/></g>
        </svg>
        <SailingBoat v-if="!town&&legs.length&&points.length===route.length"
          :legs="legs" :clock="clock" :scale="geometry.k" :offset="boatOffset"/>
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
        <button aria-label="全景地图" @click="reset(true)"><Glyph name="expand" :size="16"/></button></div>
    </div>
  </div>
</template>
<style scoped>
.hp-coast{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.sea-chart{position:absolute;--miniH:52px;--tilt:-7deg}
.hp-face :deep(.avatar){width:34px;height:34px}
.hp-mini .sr-only{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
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
@media(max-width:850px){
  .hp-world{top:108px}
  .hp-town .lab-high{bottom:calc(100% + 29px)}
  .hp-town .lab-low{top:calc(100% + 29px)}
  .hp-face.elevated :deep(.avatar){bottom:45px}
  .hp-face.elevated:after{bottom:41px}
  .hp-field{touch-action:none}
  .sea-chart{--miniH:37px}
  .hp-face :deep(.avatar){width:25px;height:25px}
}
</style>
