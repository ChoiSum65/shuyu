<script setup lang="ts">
import {statusLabel,type BookPage,type Selection} from '@shuyu/client-core'
useHead({title:'书库 · 书屿'})
const route=useRoute()
const router=useRouter()
const {toast,user,api,session}=useAccount()
const {preferred,rememberBook,source}=useReading()
const sorts:Record<string,string>={NEWEST:'最新上架',UPDATED:'最近更新',QUEUE:'排队最少',TRIPS:'漂流最多'}
const filters=computed<Record<string,string>>(()=>{
  const x:Record<string,string>={}
  for(const k of ['q','mode','status','city','category','sort','page'])if(typeof route.query[k]==='string')x[k]=String(route.query[k])
  return x
})
const {data,error,refresh,status}=await useFetch<BookPage>('/api/v1/books',{query:filters,retry:0})
const cities=computed(()=>[...data.value?.cities||[]].sort((a,b)=>a.localeCompare(b,'zh-CN')))
const labels:Record<string,string>={...statusLabel,ALL:'全部状态',NO_QUEUE:'无人排队',DRIFT:'漂流',LOAN:'借阅'}
const tags=computed(()=>Object.entries(filters.value).filter(([k,v])=>['mode','status','city','category'].includes(k)&&v&&!(k==='mode'&&v==='ALL'||k==='status'&&v==='ACTIVE')))
const filter=ref(false)
const sort=ref(false)
const panel=ref<HTMLElement>()
function apply(values:Record<string,string>){
  const query={...route.query,...values}
  if(!values.page)delete query.page
  if(query.status==='ACTIVE')delete query.status
  if(query.mode==='ALL')delete query.mode
  for(const k in query)if(!query[k])delete query[k]
  filter.value=sort.value=false
  void router.replace({query})
}
function reset(){apply({mode:'',city:'',category:'',status:'',q:''})}
function outside(e:Event){if(!panel.value?.contains(e.target as Node))sort.value=false}
function closeSort(){sort.value=false}
function key(e:KeyboardEvent){if(e.key==='Escape')sort.value=false}
function visible(){if(!document.hidden)void refresh()}
function fallback(){
  if(data.value?.fallback&&route.query.status==='NO_QUEUE'){
    apply({status:''})
    toast('「无人排队」暂未开放，已恢复流转中')
  }
}
watch(data,fallback)
onMounted(async()=>{
  document.addEventListener('pointerdown',outside)
  document.addEventListener('keydown',key)
  window.addEventListener('resize',closeSort)
  document.addEventListener('visibilitychange',visible)
  fallback()
  if(source.value.path===route.fullPath&&source.value.anchor){
    const saved=source.value
    await refresh()
    await nextTick()
    if(data.value?.items.length===0&&data.value.page>1)apply({page:String(data.value.page-1)})
    else window.scrollTo(0,saved.top)
  }
})
onBeforeUnmount(()=>{
  document.removeEventListener('pointerdown',outside)
  document.removeEventListener('keydown',key)
  window.removeEventListener('resize',closeSort)
  document.removeEventListener('visibilitychange',visible)
})
async function random(){
  try{
    const group=user.value?await api<Selection>('me/home/random'):await $fetch<Selection>('/api/v1/books/random',{query:{size:1}})
    const book=group.items[0]
    if(!book)return toast('暂时没有其他在流转的书了')
    rememberBook(book.bookNo)
    await navigateTo('/books/'+book.bookNo)
  }catch{toast('暂时无法加载，请重试')}
}
</script>
<template>
<main class="container catalog">
  <section v-if="!filters.q?.trim()" class="hero" aria-label="书屿漂流"><div class="hero-text">
    <h1>让好书，<br>漂向<span>下一站<svg viewBox="0 0 145 11" preserveAspectRatio="none" aria-hidden="true"><path d="M1 9C33 1 97-1 140 4Q145 6 141 8C89 5 50 5 10 11Z" fill="#efae54"/></svg></span></h1>
    <p>从一座城到另一座城，和陌生人共读一本书。</p>
    <button class="pill" :disabled="!session" @click="random"><Glyph name="dice" :size="19"/>随机遇见一本</button>
  </div></section>
  <div class="toolbar">
    <div class="categories" aria-label="图书分类">
      <button v-for="k in ['',...categories]" :key="k" :aria-pressed="(filters.category||'')===k" @click="apply({category:k})">{{k||'全部'}}</button>
    </div>
    <div ref="panel" class="toolset">
      <button class="tool filter" :class="{on:tags.some(([k])=>k!=='category')}" @click="filter=true;sort=false"><Glyph name="filter" :size="17"/>筛选<b v-if="tags.some(([k])=>k!=='category')">{{tags.filter(([k])=>k!=='category').length}}</b></button>
      <button class="tool sort" :aria-expanded="sort" @click="sort=!sort">{{sorts[filters.sort||'NEWEST']}}<Glyph name="down" :size="14"/></button><i/>
      <GridSwitch @change="view=>apply({view,page:filters.page||'1'})"/>
      <div v-if="sort" class="sort-menu"><button v-for="(name,k) in sorts" :key="k" :aria-pressed="(filters.sort||'NEWEST')===k" @click="apply({sort:String(k)})">{{name}}<Glyph v-if="(filters.sort||'NEWEST')===k" name="check" :size="15"/></button></div>
    </div>
  </div>
  <div v-if="tags.length||filters.q" class="matches"><span>{{filters.q?'“'+filters.q+'” · ':''}}找到 {{data?.total||0}} 本书</span>
    <button v-for="[k,v] in tags" :key="k" class="chip" @click="apply({[k]:''})">{{labels[v]||v}}<Glyph name="close" :size="13"/></button>
    <button class="text-link" @click="reset">清空条件</button>
  </div>
  <button v-if="error" class="pill outline" @click="refresh()">加载失败，重试</button>
  <BookGrid v-else-if="data?.items.length" :books="data.items" :view="route.query.view==='list'?'list':route.query.view==='grid'?'grid':preferred" :aria-busy="status==='pending'"/>
  <div v-else-if="status!=='pending'" class="empty"><Glyph name="book" :size="44"/><h2>没有找到匹配的书</h2><p>试试其他书名、作者或筛选条件。</p><button class="pill solid" @click="reset">查看全部</button></div>
  <div v-if="data&&data.total>data.pageSize" class="pages"><button :disabled="data.page===1" @click="apply({page:String(data.page-1)})">上一页</button>{{data.page}} / {{Math.ceil(data.total/data.pageSize)}}<button :disabled="data.page*data.pageSize>=data.total" @click="apply({page:String(data.page+1)})">下一页</button></div>
  <LibraryFilter v-if="filter" :values="filters" :no-queue="!!data?.noQueue" :cities="cities" @close="filter=false" @apply="apply"/>
</main>
</template>
