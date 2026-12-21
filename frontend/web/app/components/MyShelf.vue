<script setup lang="ts">
import '~/assets/received.css'
import type {Mine,Book,Past} from '@shuyu/client-core'

const tabs={mine:'我的书架',waiting:'我想读的',past:'曾经接过',saved:'我的收藏'}
const tab=String(useRoute().params.tab) as keyof typeof tabs
const books=ref<Book[]>()
const {api,panel,toast}=useAccount()
const {relation,source,preferred,refreshRelations,rememberBook}=useReading()
const info=ref<Mine>()
const shelf=useState<{bookNo:string,title:string}[]>('shelfSource',()=>[])
const route=useRoute()
const normalize=(text:string)=>text.toLowerCase().replace(/[\s《》-]/g,'')
const query=computed(()=>normalize(String(route.query.q||'')))
const allResults=computed(()=>({path:route.path,query:{...route.query,q:undefined,state:undefined}}))
const state=computed(()=>tab==='mine'?String(route.query.state||''):'')
function matches(b:Book){
  if(!state.value)return true
  return state.value==='ACTIVE'?isLive(b):state.value===b.publicStatus
}
const historyByBook=computed(()=>new Map(info.value?.past.map(h=>[h.bookNo,h])))
const recent=computed(()=>route.query.sort==='received')
const carried=computed(()=>info.value?.profile.entries.some(e=>e.kind==='RECEIVE'&&info.value?.shelf.includes(e.bookNo)))
const anyUnread=computed(()=>info.value?.past.some(h=>h.unseen))
async function seen(h:Past){
  if(!h.unseen)return
  try{
    await api('me/history/'+h.bookNo+'/seen','PUT',{station:h.station,exitedAt:h.exitedAt})
    h.unseen=false
  }catch{toast('未能保存查看进度，请稍后重试')}
}
function openPast(no:string,mine:boolean){
  rememberBook(no)
  void navigateTo('/books/'+no+'?history='+(mine?'mine':'top'))
}
const results=computed(()=>{
  const list=books.value?.filter(b=>matches(b)&&(tab!=='saved'||relation(b.bookNo)?.saved!==false)&&[b.title,b.author].some(t=>normalize(t).includes(query.value)))??[]
  if(tab==='past'&&recent.value)list.sort((a,b)=>Date.parse(historyByBook.value.get(b.bookNo)!.receivedAt)-Date.parse(historyByBook.value.get(a.bookNo)!.receivedAt))
  return list
})
const failed=ref(false)
async function load(){
  try{
    failed.value=false
    const [mine]=await Promise.all([api<Mine>('me'),refreshRelations()])
    info.value=mine
    const ids=tab==='past'?mine.past.map(h=>h.bookNo):
      tab==='mine'?mine.shelf:tab==='saved'?mine.saved:mine.waiting
    books.value=await Promise.all([...new Set(ids)].map(no=>$fetch<Book>('/api/v1/books/'+no)))
  }catch{failed.value=true}
}
watch(results,list=>{shelf.value=list.map(({bookNo,title})=>({bookNo,title}))})
watch(useState('archiveVersion',()=>0),()=>void load())
function visible(){if(!document.hidden)void load()}
onBeforeUnmount(()=>document.removeEventListener('visibilitychange',visible))
onMounted(async()=>{
  document.addEventListener('visibilitychange',visible)
  await load()
  await nextTick()
  if(route.fullPath===source.value.path)window.scrollTo(0,source.value.top)
})
useHead({title:'我的书架 · 书屿'})
</script>
<template>
  <main class="container catalog">
    <section v-if="info" class="shelf-head">
      <NuxtLink to="/me" aria-label="个人主页"><Face :index="info.profile.reader.avatar"/></NuxtLink>
      <div><h1>{{info.profile.reader.name}}的书架</h1><p>已放出 {{info.profile.sent}} 本书　·　想读名额已用 {{info.used}} / 2</p>
        <button class="mx-balance" @click="panel='credit'">珍藏资格 {{info.credits}} 次 <Glyph name="info" :size="14"/></button>
      </div>
      <NuxtLink class="rp-shelf-link" to="/me">个人主页 <Glyph name="right" :size="15"/></NuxtLink>
    </section>
    <QueueNotice v-if="info" :mine="info" first/>
    <div class="toolbar shelf-tools">
      <div class="categories"><button v-for="(title,key) in tabs" :key="key" :aria-pressed="tab===key" @click="navigateTo('/shelf/'+key)">{{key==='mine'?'我的书':title}}<i v-if="key==='past'&&anyUnread" class="rc-dot" aria-label="有新旅程"/></button></div>
      <div v-if="tab==='past'&&info?.past.length" class="rc-tools">{{results.length}} 本
        <label class="mx-filter"><select aria-label="旅程排序" :value="recent?'received':''" @change="navigateTo({query:{...route.query,sort:($event.target as HTMLSelectElement).value||undefined}},{replace:true})"><option value="">最近流转</option><option value="received">最近接过</option></select><Glyph name="down" :size="14"/></label>
      </div>
      <div v-else-if="tab!=='past'" class="toolset">
        <label v-if="tab==='mine'" class="mx-filter">
          <select aria-label="我的书状态" :value="state" @change="navigateTo({query:{...route.query,state:($event.target as HTMLSelectElement).value||undefined}},{replace:true})">
            <option value="">全部状态</option><option value="ACTIVE">流转中</option><option value="TREASURED">已珍藏</option><option value="UNLISTED">已下架</option>
          </select><Glyph name="down" :size="14"/>
        </label>
        <GridSwitch @change="view=>navigateTo({query:{...route.query,view}},{replace:true})"/></div>
    </div>
    <button v-if="failed" @click="load">加载失败，重试</button>
    <div v-else-if="books&&tab==='past'&&results.length" class="rc-cards">
      <PastJourney v-for="b in results" :key="b.bookNo+'-'+b.stations.length" :book="b" :trail="historyByBook.get(b.bookNo)!" @seen="seen(historyByBook.get(b.bookNo)!)" @open="openPast(b.bookNo,$event)"/>
    </div>
    <div v-else-if="books&&tab==='past'" class="rc-empty"><div>
      <h2>{{query?'没有找到匹配的书':carried?'这一程，还在你手中':'还没有传出或归还的书'}}</h2>
      <p>{{query?'试试其他书名或作者。':'下一位读者签收或放书人收回后，你可以在这里看到它的后续旅程。'}}</p>
      <NuxtLink class="pill solid" :to="query?allResults:carried?'/shelf/mine':'/library'">{{query?'查看全部':carried?'查看我的书':'去逛书库'}}</NuxtLink>
    </div></div>
    <BookGrid v-else-if="results.length" :books="results" :view="preferred"/>
    <div v-else-if="books" class="empty"><Glyph :name="tab==='saved'?'bookmark':'shelf'" :size="43"/>
      <h2>{{query?'本栏没有匹配的书':state?'暂无该状态的书':tab==='mine'?'书架上还没有书':tab==='waiting'?'你还没有排队想读的书':tab==='saved'?'还没有收藏的书':'还没有接过书'}}</h2>
      <p>{{query?'试试其他书名或作者。':tab==='waiting'?'打开想读的书，点「我想读」加入队列。':tab==='saved'?'遇到喜欢的书，点一下书签，方便以后再来看。':'下一段旅程，等你开启。'}}</p>
      <NuxtLink class="pill solid" :to="query||state?allResults:tab==='mine'?'/publish':'/library'">{{query||state?'查看全部':tab==='mine'?'放一本书':'去逛书库'}}</NuxtLink>
    </div>
  </main>
</template>
<style scoped>
.shelf-head .avatar{height:62px;width:62px}
.rp-shelf-link{display:flex;align-items:center;color:var(--pine);margin-left:auto}
.shelf-head button{font-size:13px;gap:5px}
@media(max-width:640px){.rp-shelf-link{display:none}.shelf-head .avatar{height:48px;width:48px}.shelf-tools{flex-wrap:wrap}}
.mx-filter{display:flex;align-items:center;position:relative;font-size:14px;color:#4b5e54;margin-right:10px}
.mx-filter select{appearance:none;border:none;background:none;padding:8px 22px 8px 0;cursor:pointer}
.mx-filter svg{position:absolute;right:0;pointer-events:none}
.shelf-head p,.mx-balance{display:inline-flex;align-items:center;vertical-align:middle}
.mx-balance{margin:6px 0 0 16px;border-radius:24px;background:#fbf2df;color:#905719;padding:4px 10px}
@media(max-width:760px){.mx-balance{margin-left:0}.shelf-head p{display:block}.shelf-tools:has(.mx-filter){flex-wrap:wrap}.shelf-tools:has(.mx-filter) .toolset{width:100%}.mx-filter{margin-right:auto}}
</style>
