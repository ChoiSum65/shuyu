<script setup lang="ts">
import '~/assets/received.css'
import type {ArchiveImpact,ArchiveAction,Past,Book,Context,Neighbors,Line} from '@shuyu/client-core'
definePageMeta({key:r=>r.path})
const route=useRoute()
const no=String(route.params.bookNo)
if(!/^B\d{8}$/.test(no))throw createError({statusCode:404})
const base='/api/v1/books/'+no
const router=useRouter()
const {panel:globalPanel,epoch,user,api,toast,session,refresh:refreshSession}=useAccount()
const trail=ref<Past>()
const historyEntry=route.query.history==='mine'||route.query.history==='top'
async function readHistory(){
  trail.value=undefined
  if(!historyEntry||!user.value||!book.value)return
  const current=epoch.value
  const record=await api<Past>('me/books/'+no+'/history').catch(()=>null)
  if(!record||current!==epoch.value||record.mine>=book.value.stations.length)return
  trail.value=record
  await nextTick()
  if(route.query.history==='mine')await log.value?.locate(record.mine-1)
  const seen=Math.min(record.station,book.value.stations.length)
  if(record.unseen)await api('me/history/'+no+'/seen','PUT',{station:seen,exitedAt:book.value.exitedAt}).catch(()=>toast('未能保存查看进度，请稍后重试'))
}
function top(){window.scrollTo({top:0})}
const {source,relation,login,refreshRelations}=useReading()
const {data:book,error,refresh}=await useFetch<Book>(base,{retry:0})
if(import.meta.server&&error.value)setResponseStatus(useRequestEvent()!,error.value.statusCode===404?404:503)
useHead({title:()=>book.value?book.value.title+' · 书屿':'找不到这本书 · 书屿'})
const start=computed(()=>book.value?.stations[0])
const last=computed(()=>book.value?.stations.at(-1))
const {data:queue,refresh:reloadQueue}=await useFetch<Line>(base+'/queue',{retry:0})
const {data:neighbors}=await useFetch<Neighbors>(base+'/neighbors',{query:source.value.path.startsWith('/library')?Object.fromEntries(new URLSearchParams(source.value.path.split('?')[1])):{},retry:0})
const origin=ref('/library')
const from=computed(()=>sourceName(origin.value))
const shelf=useState<{bookNo:string,title:string}[]>('shelfSource',()=>[])
const near=computed(()=>{
  const pool=shelf.value||[]
  const i=pool.findIndex(v=>v.bookNo===no)
  if(origin.value.startsWith('/shelf')&&i!==-1)return pool.length<2?[]:[pool[(i+pool.length-1)%pool.length]!,pool[(i+1)%pool.length]!]
  return neighbors.value?.items||[]
})
function back(){
  if(history.state?.back===origin.value)history.back()
  else void navigateTo(origin.value)
}
const context=ref<Context>()
const archive=ref<ArchiveImpact>()
const operation=ref<ArchiveAction>()
const erase=computed(()=>archive.value?.actions.find(a=>a==='ANONYMIZE'||a==='DELETE'))
async function archived(action?:ArchiveAction){
  operation.value=undefined
  trail.value=undefined
  if(action==='DELETE'||action==='ANONYMIZE')shelf.value=(shelf.value||[]).filter(v=>v.bookNo!==no)
  if(action==='DELETE'){
    await navigateTo('/shelf/mine',{replace:true})
    toast('已永久删除这本书')
    return
  }
  await changed()
}
const failed=ref(false)
const panel=ref('')
const log=ref<{locate:(i:number)=>void}>()
const image=ref(0)
let generation=0
const schedule=useDeadline(visible)
let autoJoin=route.query.intent==='join'
async function changed(){
  panel.value=''
  await Promise.all([loadContext(),refresh(),reloadQueue()])
}
async function loadContext(){
  const request=++generation
  context.value=undefined
  archive.value=undefined
  failed.value=false
  if(!book.value||document.hidden)return
  try{
    const result=await $fetch<Context>('/api/v1/me/books/'+no+'/context',{retry:0,cache:'no-store'})
    if(request!==generation||result.bookNo!==no)return
    context.value=result
    if(user.value){
      const preview=await api<ArchiveImpact>('me/books/'+no+'/archive').catch(()=>undefined)
      if(request!==generation)return
      archive.value=preview
    }
    schedule(result.respondBy,result.serverTime)
    if(autoJoin&&user.value&&result.action!=='LOGIN'){
      autoJoin=false
      if(result.action==='VIEW'&&!result.ownCopy)panel.value='join'
      await navigateTo('/books/'+no,{replace:true})
    }
  }catch{if(request===generation)failed.value=true}
}
function visible(){
  if(!document.hidden){void refresh();void reloadQueue();void refreshRelations()}
  void loadContext()
}
function openQueue(){panel.value='queue';void reloadQueue()}
function queueAction(){
  panel.value=''
  if(!user.value)void login(no,'join')
  else panel.value='join'
}
watch(useState('archiveVersion',()=>0),()=>{trail.value=undefined;panel.value='';void loadContext()})
watch(epoch,()=>{operation.value=undefined;panel.value='';void loadContext();void readHistory()})
function missingBook(){
  if(error.value?.statusCode!==404)return false
  // An old link has no reliable origin. Never send a reader back into a stale handoff.
  const back=safePath(history.state?.back,'/')
  const destination=/^\/(library|shelf|me|messages|readers)(?:\/|\?|$)/.test(back)?back:'/'
  // Route changes and initial sign-in both clear notices. Explain the fallback on arrival.
  void router.replace(destination).then(async failure=>{
    if(failure)return
    await nextTick()
    if(!session.value)await refreshSession()
    if(router.currentRoute.value.fullPath===router.resolve(destination).fullPath)toast('图书已移除或不存在')
  })
  return true
}
onMounted(()=>{
  if(missingBook())return
  watch(error,missingBook)
  void readHistory()
  const path=safePath(history.state?.back,source.value.path)
  origin.value=path.startsWith('/publish')||path===route.fullPath?'/library':path
  void loadContext()
  if(route.query.queue==='1')panel.value='queue'
  document.addEventListener('visibilitychange',visible)
})
onBeforeUnmount(()=>{generation++;document.removeEventListener('visibilitychange',visible)})
</script>
<template>
<main v-if="book&&start&&last" class="container book-page">
  <nav v-if="trail" class="rc-nav" aria-label="旅程导航">
    <button @click="origin.startsWith('/shelf/past')?back():navigateTo('/shelf/past')"><Glyph name="back" :size="17"/>曾经接过</button>
    <button class="rc-top" aria-label="回到书籍详情" @click="top"><BookCover :book="book"/><b>{{book.title}}</b><Glyph name="up" :size="15"/></button>
    <div><button @click="log?.locate(trail.mine-1)">我的一站</button><i/><button @click="log?.locate(book.stations.length-1)">最新一站</button></div>
  </nav>
  <nav v-else class="book-nav">
    <button @click="back"><Glyph name="back"/>返回{{from}}</button>
    <div v-if="near[0]&&near[1]">
      <button :title="near[0].title" @click="navigateTo('/books/'+near[0]!.bookNo,{replace:true})"><Glyph name="left" :size="15"/>上一本</button><i/>
      <button :title="near[1].title" @click="navigateTo('/books/'+near[1]!.bookNo,{replace:true})">下一本<Glyph name="right" :size="15"/></button>
    </div>
  </nav>
  <div class="volume-layout">
    <section class="feature summary">
      <button class="stage big-stage" :style="tint(book)" aria-label="放大封面" @click="panel='zoom';image=0">
        <BookCover :book="book" large/><span class="expand"><Glyph name="expand" :size="17"/></span><span v-if="book.photos.length>1" class="photo-count">{{book.photos.length}} 张实拍</span>
      </button>
      <div class="feature-title">
        <div class="title-row"><h1>{{book.title}}</h1><span class="mode" :class="{loan:book.mode==='LOAN'}">{{book.mode==='DRIFT'?'漂流':'借阅'}}</span></div>
        <p class="credits"><span><template v-if="book.authorCountry?.trim()">[{{book.authorCountry.trim()}}] </template>{{book.author}}</span><template v-if="book.publisher"><i/>{{book.publisher}}</template><template v-if="book.year"><i/>{{book.year}} 年</template></p>
        <p class="biblio">{{book.category}}<i/>{{book.bookNo}}<template v-if="book.isbn"><i/>ISBN {{book.isbn}}</template></p>
      </div>
      <div class="feature-text">
        <p v-if="book.synopsis?.trim()" class="synopsis">{{book.synopsis.trim()}}</p>
        <div class="condition"><button :title="'由放书人'+start.reader+'于上架时标注，书况可能变化'" @click="panel='condition'">书况 <Glyph name="info" :size="14"/></button>
          <span v-for="item in book.conditions" :key="item">{{item==='其他'&&book.conditionNote?book.conditionNote:item}}</span>
          <span v-if="!book.conditions.length">未标注</span>
        </div>
      </div>
      <div class="letter"><div>
        <NuxtLink v-if="start.readerId" class="rp-link" :to="'/readers/'+start.readerId"><Face :index="start.avatar||0" style="--av:27px"/><strong>{{start.reader}}</strong></NuxtLink><strong v-else>某位读者</strong><span>放书人的话</span><LetterStamp/>
      </div><blockquote>{{book.note.length>92?book.note.slice(0,90)+'…':book.note||'放书人没有留下寄语。'}}</blockquote>
      <button v-if="book.note.length>92" class="text-link" @click="log?.locate(0)">读完整寄语 <Glyph name="down"/></button></div>
    </section>
    <section class="availability" :class="{'mx-closed':!isLive(book),'is-kept':book.publicStatus==='TREASURED'}">
      <div class="available-top"><VolumeStatus :book="book"/><ChangedAt :at="book.updatedAt"/></div>
      <div class="holder">
        <NuxtLink v-if="last.readerId" :to="'/readers/'+last.readerId"><Face :index="last.avatar||0" style="--av:46px"/></NuxtLink>
        <Face v-else :index="-1" style="--av:46px"/>
        <div><b><NuxtLink v-if="last.readerId" class="rp-link" :to="'/readers/'+last.readerId">{{last.reader}}</NuxtLink><template v-else>某位读者</template></b>
          <span>{{isLive(book)?'当前持有人':book.publicStatus==='UNLISTED'?'下架人':'珍藏人'}}</span><p><span class="place"><Glyph name="pin" :size="14"/>{{last.city}}</span><i/>{{isLive(book)?'已停留 '+book.stayDays+' 天':flowTime(book.exitedAt||book.updatedAt).slice(0,10).replaceAll('-','.')}}</p></div>
      </div>
      <div v-if="!isLive(book)" class="mx-reason">
        <Glyph :name="book.publicStatus==='UNLISTED'?'retired':'medal'" :size="20"/>
        <div v-if="book.publicStatus==='UNLISTED'"><b>下架原因</b><p>{{book.exitReason||'未记录原因'}}</p></div>
        <div v-else>这本书已被留下，不再接受排队。</div>
      </div>
      <button v-if="isLive(book)" class="lineup" @click="openQueue"><span>{{book.queueSize?book.queueSize+' 人排队':'暂时无人排队'}}</span>
        <span class="faces"><Face v-for="p in queue?.items.slice(0,4)" :key="p.publicId" :index="p.avatar" style="--av:29px"/><span v-if="book.queueSize>4">+{{book.queueSize-4}}</span></span><Glyph name="right" :size="16"/>
      </button>
      <ReaderActions v-if="context" :restore="archive?.actions.includes('RESTORE')" @restore="operation='RESTORE'" :book="book" :context="context" @queue="openQueue" @want="panel='join'" @leave="panel='leave'"  @log="log?.locate(Math.max(0,book.stations.length-1))"/>
      <button v-else-if="failed" @click="loadContext">读者信息未加载，重试 ↻</button><p v-else>正在核对读者身份…</p>
      <button v-if="user&&relation(no)?.published&&start.readerId===user.publicId" class="edit-volume text-link" @click="panel='edit'"><Glyph name="pencil" :size="15"/>编辑书籍</button>
      <div v-if="archive?.actions.includes('UNLIST')" class="mx-controls">
        <button v-if="book.mode==='DRIFT'" class="mx-count" @click="globalPanel='credit'"><Glyph name="medal" :size="16"/>珍藏资格 {{archive.credits}} 次 <Glyph name="info" :size="14"/></button>
        <button class="mx-retire" @click="operation='UNLIST'"><Glyph name="retired" :size="16"/>下架</button>
      </div>
      <div v-else-if="erase" class="mx-controls mx-private"><button class="mx-erase" @click="operation=erase"><Glyph name="erase" :size="15"/>抹除我的痕迹</button></div>
    </section>
    <ArchiveDialog v-if="operation&&user" :no="no" :action="operation" @changed="archived" @close="operation=undefined"/>
    <JourneyLog ref="log" :mine="trail?trail.mine-1:undefined" :book="book"/>
    <section v-if="neighbors?.related.length" class="more"><h2>你可能也想读</h2>
      <NuxtLink v-for="other in neighbors.related" :key="other.bookNo" class="more-book" :to="'/books/'+other.bookNo">
        <BookCover :book="other"/><div><h3 class="ellipsis">{{other.title}}</h3><p>{{other.author}}</p><VolumeStatus :book="other"/></div><Glyph name="right" :size="16"/>
      </NuxtLink>
    </section>
  </div>
  <Sheet v-if="panel==='condition'" title="书况" @close="panel=''"><p>由放书人「{{start.reader}}」于上架时标注，阅读和传递过程中可能发生变化。</p><p>{{book.conditions.join(' · ')||'未标注'}} {{book.conditionNote}}</p></Sheet>
  <Sheet v-if="panel==='zoom'" :title="book.title" class="zoom-sheet" @close="panel=''">
    <button class="zoom-image" @click="panel=''"><BookCover :book="{...book,photos:book.photos.slice(image)}" large/></button>
    <div v-if="book.photos.length>1" class="photo-list"><button v-for="(id,i) in book.photos" :key="id" :aria-label="'第 '+(i+1)+' 张'" @click="image=i"><img :src="'/api/v1/media/'+id+'?thumb=true'" alt=""/></button></div>
  </Sheet>
  <Sheet v-if="panel==='queue'&&isLive(book)" title="排队读者" @close="panel=''">
    <p class="subtitle">《{{book.title}}》 · {{queue?.items.length||0}} 人排队{{context?.queuePosition?' · 你在第 '+context.queuePosition+' 位':''}}</p>
    <ol class="waiting"><li v-for="(p,i) in queue?.items" :key="p.publicId"><span>{{i+1}}</span>
      <NuxtLink class="rp-link" :to="'/readers/'+p.publicId"><Face :index="p.avatar"/>{{p.name}}</NuxtLink><b v-if="!i">队首</b><b v-if="p.publicId===user?.publicId">我</b>
    </li></ol>
    <p v-if="!queue?.items.length">{{context?.role==='HOLDER'?'还没有读者排队':'还没有人排队，成为第一位想读的人吧。'}}</p>
    <div class="modal-actions"><button v-if="context&&['LOGIN','VIEW'].includes(context.action)&&!context.ownCopy" class="pill solid" @click="queueAction">我想读</button><button v-else-if="context?.action==='POSITION'" class="pill solid" @click="panel='leave'">退出排队</button><NuxtLink v-else-if="context?.cycleId" class="pill solid" :to="flowPath(no,context)">{{context.action==='RESPOND'?'查看邀请':'查看进度'}}</NuxtLink><button v-else class="pill solid" @click="panel=''">知道了</button></div>
  </Sheet>
  <QueueDialog v-if="panel==='join'||panel==='leave'" :book="book" :leave="panel==='leave'" @close="panel=''" @changed="changed"/>
  <VolumeEdit v-if="panel==='edit'" :book="book" @close="panel=''" @saved="panel='';refresh()"/>
</main>
<main v-else class="blank"><h1>{{error?.statusCode===404?'找不到这本书':'暂时无法加载书页'}}</h1><NuxtLink v-if="error?.statusCode===404" to="/">返回首页</NuxtLink><NuxtLink v-else to="/library">回到书库</NuxtLink></main>
</template>
