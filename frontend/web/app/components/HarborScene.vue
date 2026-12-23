<script setup lang="ts">
import {advance,cycle,storyCities,received,statusLabel,type Book,type Stats,type Visit,type Selection} from '@shuyu/client-core'
const props=defineProps<{books:Book[],stats?:Stats,activity:Book[],picks:Book[]}>()
const emit=defineEmits<{batch:[],reload:[]}>()
const {panel,user,api,toast}=useAccount()
const {relations,relation,contexts,rememberBook,login}=useReading()
const modes={live:['live','漂流现场'],fresh:['sprout','新书出发'],next:['heart','等你接力'],trail:['path','漂流足迹']} as const
type Mode=keyof typeof modes
const mode=ref<Mode>('live')
const pool=ref<Book[]>(props.books)
const frameCities=computed(()=>storyCities(pool.value))
const current=ref<Book>(props.books[0]!)
const index=computed(()=>pool.value.findIndex(b=>b.bookNo===current.value.bookNo))
const joining=ref(false)
const focus=ref(false),town=ref(''),log=ref(-1),highlight=ref(''),fold=ref(false)
const paused=ref(false),progress=reactive({value:0}),dialog=ref(''),loading=ref(false)
const cities=computed(()=>[...props.stats?.cities||[]].sort((a,b)=>a.localeCompare(b,'zh-CN')))
const visit=ref<Visit>({here:[],past:[]})
const groups=computed(()=>({here:visit.value.here,past:visit.value.past}))
const page=ref(1),more=ref(false)
const feed=ref<HTMLElement>()
const offset=ref(0)
const news=computed(()=>props.activity.slice(offset.value).concat(props.activity.slice(0,offset.value)).slice(0,3))
const here=(b:Book)=>b.stations.at(-1)!.city
function story(b:Book,i=-1){
  const station=i>=0?b.stations[i]:[...b.stations].reverse().find(s=>s.kind!=='PUBLISH'&&s.message)
  const s=station||b.stations[0]!
  return {...s,index:b.stations.indexOf(s),quote:s.kind==='PUBLISH'?b.note:s.message}
}
const card=computed(()=>story(current.value,log.value))
const link=computed(()=>'/books/'+current.value.bookNo)
const taskAction=computed(()=>{
  const c=contexts.value[current.value.bookNo]
  if(c?.action==='MANAGE'&&current.value.publicStatus==='DRIFT_READING')return '看完了'
  if(c?.action==='RESPOND')return '查看邀请'
  if(c?.cycleId)return '查看进度'
  if(c?.action==='MANAGE'&&current.value.queueSize&&current.value.publicStatus.endsWith('READY'))return current.value.mode==='LOAN'?'发起借出':'我要传递'
  return ''
})
const task=computed(()=>{
  if(taskAction.value)return taskAction.value
  const no=current.value.bookNo,c=contexts.value[no],r=relation(no)
  if(c?.queuePosition)return '已排第 '+c.queuePosition+' 位'
  if(r?.held||r?.published)return '查看详情'
  return '我想读'
})
const shelfLink=computed(()=>!!taskAction.value||task.value==='查看详情')
function detail(action=false){
  const no=current.value.bookNo
  rememberBook(no)
  if(action&&task.value==='我想读'){
    if(!user.value)return login(no,'join')
    joining.value=true;return
  }
  if(action&&taskAction.value)return navigateTo(flowPath(no,contexts.value[no]))
  if(action&&contexts.value[no]?.queuePosition)return navigateTo(link.value+'?queue=1')
  return navigateTo(link.value)
}
function snapshot(){
  return {no:current.value.bookNo,mode:mode.value,paused:paused.value,progress:progress.value,focus:focus.value,town:town.value,log:log.value}
}
type Position=ReturnType<typeof snapshot>
const playback=useState<{last?:Position,stack:Position[]}>('playback',()=>({stack:[]}))
const history=ref<Position[]>([])
function push(){
  history.value=[...history.value.slice(-15),snapshot()]
  fold.value=false
}
function show(b:Book,focused=false,i=-1){
  current.value=b
  focus.value=focused
  log.value=i
  town.value=''
  progress.value=0
  if(focused)paused.value=true
}
function change(delta:number){
  history.value=[]
  show(pool.value[index.value<0?0:cycle(index.value,delta,pool.value.length)]!)
}
function toggle(){
  if(paused.value&&focus.value){
    if(index.value<0)pool.value=[current.value,...pool.value]
    history.value=[]
    focus.value=false
    log.value=-1
  }
  paused.value=!paused.value
}
function keyboardPause(e:FocusEvent){
  const el=e.target as HTMLElement
  if(el.matches(':focus-visible')&&!el.closest('.hp-pager'))paused.value=true
}
function stop(i:number){
  if(!focus.value||town.value)push()
  town.value=''
  focus.value=paused.value=true
  log.value=i
}
let version=0
async function run(fn:(valid:()=>boolean)=>Promise<void>){
  const seq=++version
  loading.value=true
  dialog.value=''
  highlight.value=''
  try{await fn(()=>seq===version)}
  catch{if(seq===version)toast('暂时无法加载，请稍后再试')}
  finally{if(seq===version)loading.value=false}
}
function theme(next:Mode,saved?:Position){
  return run(async valid=>{
    let items=next==='live'?props.books:next==='next'&&user.value?(await api<Selection>('me/home')).items:
      (await $fetch<Selection>('/api/v1/home?theme='+next)).items
    if(!valid())return
    if(!items.length){
      if(!saved){toast('这个主题暂时没有书，试试其他探索方式');return}
      next='live';items=props.books
    }
    let b=items.find(v=>v.bookNo===(saved?.no||current.value.bookNo))
    if(!b&&saved?.focus){
      try{b=await $fetch<Book>('/api/v1/books/'+saved.no)}catch{b=undefined}
    }
    if(!valid()||!items.length)return
    mode.value=next
    pool.value=items
    if(!saved)history.value=[]
    const restoring=!!(b&&isLive(b)&&saved)
    show(restoring?b!:items[0]!,restoring&&saved!.focus,restoring?saved!.log:-1)
    paused.value=restoring?saved!.paused:false
    if(restoring)progress.value=saved!.progress
    if(saved?.town)await city(saved.town,false,true)
  })
}
function back(){
  const last=history.value.pop()
  return theme(last?.mode||'live',last)
}
function pick(b:Book,latest=false){
  return run(async valid=>{
    const found=await $fetch<Book>('/api/v1/books/'+b.bookNo).catch(error=>{
      if(error.statusCode===404)return null
      throw error
    })
    if(!valid())return
    if(!found||!isLive(found)){toast('这本书的旅程已结束');emit('reload');return}
    push()
    show(found,true,latest?found.stations.length-1:-1)
    window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  })
}
function wind(){
  return run(async valid=>{
    const no=current.value.bookNo
    const items=user.value?(await api<Selection>('me/home/random?exclude='+no)).items:
      (await $fetch<Selection>('/api/v1/books/random?size=24&exclude='+no)).items
    if(!valid())return
    const b=items.find(b=>here(b)!==here(current.value))||items[0]
    if(!b){toast('暂时没有其他漂流中的书');return}
    push();show(b,true)
  })
}
function city(name:string,append=false,restore=false){
  return run(async valid=>{
    const n=append?page.value+1:1
    const v=await $fetch<Visit>('/api/v1/cities/'+encodeURIComponent(name)+'/books?page='+n)
    if(!valid())return
    if(!append&&!restore)push()
    visit.value=append?{here:visit.value.here.concat(v.here),past:visit.value.past.concat(v.past)}:v
    page.value=n
    more.value=v.here.length===60||v.past.length===60
    town.value=name
    paused.value=true
  })
}
let frame=0,previous=0
const mapBusy=ref(false),touching=ref(false)
const still=computed(()=>mapBusy.value||touching.value||paused.value||!!panel.value||!!dialog.value||loading.value||joining.value)
function sync(){
  cancelAnimationFrame(frame)
  previous=0
  if(!still.value&&!document.hidden)frame=requestAnimationFrame(tick)
}
function tick(now:number){
  if(previous){
    const step=advance(progress.value,Math.min(now-previous,100),current.value.stations.length-1)
    progress.value=step.progress
    if(step.finished){
      if(!feed.value?.matches(':hover,:focus-within')&&props.activity.length)offset.value=(offset.value+1)%props.activity.length
      change(1)
    }
  }
  previous=now
  frame=requestAnimationFrame(tick)
}
function escape(e:KeyboardEvent){
  if(e.defaultPrevented||e.isComposing||(e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable]')))return
  if(e.key==='Escape'&&!dialog.value&&!panel.value&&history.value.length&&!document.querySelector('dialog[open]'))void back()
}
watch(still,sync)
watch(()=>props.books,()=>{if(props.books.length)void theme(mode.value,snapshot())})
watch(user,()=>{joining.value=false;if(mode.value==='next')void theme('next',snapshot())})
onMounted(()=>{
  const saved=playback.value.last
  if(saved){
    history.value=playback.value.stack
    void theme(saved.mode,saved)
  }else paused.value=matchMedia('(prefers-reduced-motion: reduce)').matches
  document.addEventListener('visibilitychange',sync)
  window.addEventListener('keydown',escape)
  sync()
})
onBeforeUnmount(()=>{
  version++
  playback.value={last:snapshot(),stack:history.value}
  document.removeEventListener('visibilitychange',sync)
  window.removeEventListener('keydown',escape)
  cancelAnimationFrame(frame)
})
let touch:Touch|undefined,handle=false
function begin(e:TouchEvent){
  touching.value=true
  touch=e.touches.length===1?e.touches[0]:undefined
  handle=!!(e.target as Element).closest('.hp-handle')
}
function end(e:TouchEvent){
  const start=touch,p=e.changedTouches[0]
  touch=undefined
  touching.value=e.touches.length>0
  if(!start||!p||start.identifier!==p.identifier||touching.value||e.type==='touchcancel')return
  const x=p.clientX-start.clientX,y=p.clientY-start.clientY
  // Mobile browsers can suppress the synthetic click just after the handle moves.
  // Consume a short tap here and keep the button click for mouse and keyboard.
  if(handle&&e.cancelable&&Math.hypot(x,y)<8){
    fold.value=!fold.value
  }else if(handle&&Math.abs(y)>32&&Math.abs(y)>Math.abs(x)*1.3){
    fold.value=y>0
  }else if(!town.value&&Math.abs(x)>48&&Math.abs(x)>Math.abs(y)*1.5){
    change(x>0?-1:1)
  }else return
  if(e.cancelable)e.preventDefault()
}
</script>
<template>
  <div class="hp-atlas">
    <section class="hp-scene" :class="{'hp-still':still,'hp-folded':fold}" aria-label="漂流地图" @focusin="keyboardPause"
      @keydown.left.prevent="change(-1)" @keydown.right.prevent="change(1)">
      <RouteMap @interacting="mapBusy=$event" :book="current" :books="activity" :frame-cities="index<0?undefined:frameCities" :station="log" :clock="progress" :highlight="highlight" :town="town" @city="city" @stop="stop" @pick="pick" @find="dialog='探索城市'"/>
      <div class="hp-heading"><h1>此刻，书正在路上</h1>
        <p><b>{{stats?.books||books.length}}</b> 本书，在 <b>{{cities.length}}</b> 座城市间，连接 <b>{{stats?.readers||0}}</b> 位读者</p>
        <button class="hp-wind pill solid" @click="wind"><Glyph name="air" :size="20"/>随风漂流</button>
      </div>
      <div class="hp-modes" role="group" aria-label="探索方式">
        <button v-for="([icon,title],key) in modes" :key="key" :aria-pressed="mode===key" @click="theme(key)"><Glyph :name="icon"/>{{title}}</button>
      </div>
      <aside class="hp-panel" :class="{'hp-city':town,'hp-focused':focus}" tabindex="0" aria-label="书籍和城市故事" :aria-busy="loading"
        @touchstart.passive="begin" @touchend="end" @touchcancel="end">
        <button class="hp-handle" :aria-expanded="!fold" aria-label="展开或收起故事" @click="fold=!fold"><i/></button>
        <div class="hp-topline">
          <button v-if="history.length" class="hp-round" aria-label="返回上一步" @click="back"><Glyph name="back"/></button>
          <span v-else class="hp-ribbon"><Glyph name="book" :size="20"/></span>
          <b class="hp-story-label">{{town?'城市书单':focus?'这本书的旅程':mode==='live'?'漂流故事':modes[mode][1]}}</b>
          <b v-if="fold" class="hp-fold-title">{{town?town+'书单':current.title}}</b>
          <button v-if="town" class="hp-round" aria-label="关闭城市书单" @click="back"><Glyph name="close"/></button>
          <div v-else class="hp-pager">
            <span v-if="index>=0&&!focus">{{String(index+1).padStart(2,'0')}} <i>/</i> {{String(pool.length).padStart(2,'0')}}</span>
            <button class="hp-round" aria-label="上一本" @click="change(-1)"><Glyph name="left" :size="15"/></button>
            <button class="hp-round" data-sea="play" :aria-label="paused?'继续航行':'暂停航行'" @click="toggle"><Glyph :name="paused?'play':'pause'" :size="14"/></button>
            <button class="hp-round" aria-label="下一本" @click="change(1)"><Glyph name="right" :size="15"/></button>
          </div>
        </div>
        <div v-if="town" class="hp-city-panel">
          <div class="hp-townhead"><h2>{{town}}</h2><button @click="dialog='探索城市'">切换城市 <Glyph name="down" :size="14"/></button></div>
          <div class="hp-town-books">
            <template v-for="(items,key) in groups" :key="key">
              <h3 v-if="items.length">{{key==='here'?'正在这里':'曾经路过'}} <small>{{items.length}}</small></h3>
              <button v-for="b in items" :key="b.bookNo" class="hp-other" @click="pick(b)">
                <BookCover :book="b"/><span><b class="ellipsis">{{b.title}}</b><span>{{b.author}}</span></span>
                <em>{{key==='here'?(!b.queueSize&&b.publicStatus.endsWith('READY')?'无人排队':statusLabel[b.publicStatus]):'现居'+here(b)}}</em><Glyph name="right" :size="14"/>
              </button>
            </template>
            <button v-if="more" :disabled="loading" @click="city(town,true)">加载更多</button>
            <p v-if="!visit.here.length&&!visit.past.length" class="hp-town-empty">暂时没有流转中的书经过这里。</p>
          </div>
          <button class="pill solid" @click="visit.here.length?navigateTo({path:'/library',query:{city:town}}):wind()">{{visit.here.length?'查看'+town+'的全部图书':'随风漂流'}} <Glyph name="arrow" :size="16"/></button>
        </div>
        <div v-else :key="current.bookNo" class="hp-story">
          <div class="hp-storybook">
            <button class="hp-storycover" :aria-label="'打开《'+current.title+'》'" @click="detail()"><BookCover :book="current"/></button>
            <div class="hp-stats"><NuxtLink class="hp-titlelink" :to="link" @click="rememberBook(current.bookNo)"><h2>{{current.title}}</h2></NuxtLink>
              <p>{{current.author}}</p>
              <button v-if="current.stations.length>1" class="hp-journey" @click="focus?back():stop(card.index)">
                <span>{{current.stations.at(-1)?.kind==='RETURN'?current.stations.at(-2)?.city:current.stations[0]?.city}}</span><Glyph name="arrow" :size="16"/>
                <span>{{current.stations.at(-1)?.kind==='RETURN'?'已归还至':''}}{{here(current)}}</span>
              </button>
              <button v-else class="hp-journey" @click="city(here(current))"><Glyph name="pin" :size="15"/>{{here(current)}}出发</button>
              <div><span>{{trips(current)}}</span><i/><span>{{current.queueSize}} 人排队</span></div>
            </div>
          </div>
          <div v-if="focus" class="hp-stops" aria-label="读者足迹">
            <button v-for="(s,i) in current.stations" :key="i" :aria-pressed="i===card.index" @click="stop(i)">{{s.city}}</button>
          </div>
          <div class="hp-letter">
            <div class="hp-by"><Face :index="card.readerId?(card.avatar??0):-1"/><b class="ellipsis">{{card.reader}}</b>
              <button @click="city(card.city)"><Glyph name="pin" :size="13"/>{{card.city}}<Glyph name="right" :size="12"/></button><span class="hp-quote" aria-hidden="true">”</span>
            </div>
            <p>{{card.quote||card.reader+'于 '+card.date+' 在'+card.city+({PUBLISH:'放出',RECEIVE:'接过',RETURN:'收回'}[card.kind])+'了这本书。'}}</p>
          </div>
          <button v-if="focus" class="hp-branch" @click="city(card.city)">从{{card.city}}发现另一本书 <Glyph name="arrow" :size="15"/></button>
          <div class="hp-actions"><button class="pill solid" @click="detail(true)"><Glyph :name="task==='我想读'?'heart':'shelf'"/>{{task}}</button>
            <button class="pill" @click="shelfLink?navigateTo('/shelf/mine'):detail()">{{shelfLink?'我的书架':'查看详情'}} <Glyph name="arrow" :size="16"/></button>
          </div>
        </div>
      </aside>
    </section>
    <section v-if="activity.length" ref="feed" class="hp-feed" aria-label="漂流动态">
      <button class="hp-newslabel" aria-label="查看全部漂流动态" aria-haspopup="dialog" @click="dialog='漂流动态'"><i/>漂流动态<span>全部 <Glyph name="right" :size="14"/></span></button>
      <div class="hp-news">
        <HarborNews v-for="b in news" :key="b.bookNo" :book="b" @click="pick(b,true)" @pointerenter="highlight=here(b)" @pointerleave="highlight=''" @focus="highlight=here(b)" @blur="highlight=''"/>
      </div>
    </section>
  </div>
  <section v-if="picks.length" class="container hp-picks">
    <div class="hp-pick-title"><h2>值得遇见的书</h2><button v-if="stats&&stats.books>3" @click="emit('batch')"><Glyph name="cycle" :size="16"/>换一批</button></div>
    <div class="hp-pick-list"><article v-for="b in picks" :key="b.bookNo" :style="tint(b)">
      <button class="hp-pick" @click="pick(b)">
        <BookCover :book="b"/><span><small><Glyph name="path" :size="15"/>{{received(b)?'在'+here(b)+'等你接力':b.mode==='LOAN'?'等待第一位借阅者':'等待第一位读者'}}</small>
          <strong>{{b.title}}</strong><span>{{story(b).quote?'“'+story(b).quote+'”':b.author}}</span><em class="ellipsis">{{story(b).reader}} · {{story(b).city}}</em>
        </span>
      </button>
    </article></div>
  </section>
  <QueueDialog v-if="joining" :book="current" @close="joining=false" @changed="joining=false;emit('reload')"/>
  <Sheet v-if="dialog" :title="dialog" @close="dialog=''">
    <div v-if="dialog==='漂流动态'" class="hp-newslist"><HarborNews v-for="b in activity" :key="b.bookNo" :book="b" @click="pick(b,true)"/></div>
    <div v-else class="hp-cities">
      <button v-if="relations.city" class="my-town" @click="city(relations.city)"><Glyph name="target"/>我的城市 · {{relations.city}}</button>
      <div><button v-for="c in cities" :key="c" :class="{here:town===c}" @click="city(c)">{{c}}</button></div>
    </div>
  </Sheet>
</template>
