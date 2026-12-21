<script setup lang="ts">
import type {Inbox,Book} from '@shuyu/client-core'
import '~/assets/inbox.css'
useHead({title:'消息中心 · 书屿'})
const {api,refresh,user,toast}=useAccount()
const list=ref<Inbox>([]),books=ref<Record<string,Book>>({})
const unread=computed(()=>list.value.filter(item=>item.unread))
const ordinary=computed(()=>unread.value.some(m=>!m.important))
const important=computed(()=>unread.value.some(m=>m.important))
const filter=ref(false),loading=ref(true),busy=ref(false),failed=ref(false)
const items=computed(()=>filter.value?unread.value:list.value)
function stamp(iso:string){
  const date=flowTime(iso)
  const today=flowTime(new Date().toISOString()).slice(0,10)
  const days=(Date.parse(today)-Date.parse(date.slice(0,10)))/86400000
  return (days===0?'今天':days===1?'昨天':date.slice(0,10))+date.slice(10)
}
function back(){
  if(safePath(history.state?.back,''))history.back()
  else void navigateTo('/')
}
let seq=0
async function load(){
  const current=++seq
  failed.value=false
  try{
    const result=await api<Inbox>('me/messages')
    const covers=await Promise.all([...new Set(result.map(m=>m.bookNo))].map(n=>$fetch<Book>('/api/v1/books/'+n).catch(e=>{
      if(e.statusCode!==404)throw e
      return null
    })))
    if(seq!==current)return
    books.value=Object.fromEntries(covers.flatMap(b=>b?[[b.bookNo,b]]:[]))
    list.value=result
    await refresh()
  }catch{if(seq===current)failed.value=true}
  finally{if(seq===current)loading.value=false}
}
watch(useState('archiveVersion',()=>0),()=>void load())
function visible(){
  if(document.hidden){seq++;loading.value=true;list.value=[]}
  else void load()
}
onMounted(()=>{void load();document.addEventListener('visibilitychange',visible)})
onBeforeUnmount(()=>{seq++;document.removeEventListener('visibilitychange',visible)})
async function read(item?:Inbox[number],ack=false){
  if(busy.value)return
  busy.value=true
  try{
    const mixed=important.value
    if(ack||!item||item.unread&&!item.important)
      await api('me/messages/'+(item?item.id+(ack?'/acknowledge':'/read'):'read-ordinary'),'POST',{})
    await load()
    if(ack)return
    if(!item){toast(mixed?'普通消息已标为已读':'已全部标为已读');return}
    const latest=list.value.find(m=>m.id===item.id)
    if(!latest||!books.value[item.bookNo])return toast('图书已移除')
    await navigateTo(latest.cycleId?'/transfers/'+latest.cycleId+'?book='+latest.bookNo:'/books/'+latest.bookNo)
  }catch(e){
    if(item&&(e as {data?:{code?:string}}).data?.code==='MESSAGE_MISSING'){
      list.value=list.value.filter(m=>m.id!==item.id)
      await load()
      toast('图书已移除')
    }else toast('消息未能更新，请重试')
  }
  finally{busy.value=false}
}
</script>
<template>
  <main class="container"><section class="im-page">
    <button class="im-back" @click="back"><Glyph name="back"/>返回</button>
    <div class="im-heading"><h1>消息中心</h1><span v-if="user"><Face :index="user.avatar" style="--av:28px"/>{{user.name}}</span></div>
    <div class="im-tools">
      <div><button :aria-pressed="!filter" @click="filter=false">全部</button><button :aria-pressed="filter" @click="filter=true">未读 <b v-if="unread.length">{{unread.length}}</b></button></div>
      <button v-if="ordinary" class="im-mark" :disabled="busy" @click="read()"><Glyph name="check"/>{{important?'普通消息标为已读':'全部标为已读'}}</button>
    </div>
    <button v-if="failed" class="im-back" @click="load">加载失败，重试</button>
    <div v-else-if="loading" class="im-empty">正在加载消息…</div>
    <ol v-else-if="items.length" class="im-list">
      <li v-for="m in items" :key="m.id" class="im-row" :class="{'im-new':m.unread,'im-required':m.important&&m.unread}">
        <button class="im-open" :disabled="busy||!books[m.bookNo]" @click="read(m)">
          <BookCover v-if="books[m.bookNo]" :book="books[m.bookNo]!"/>
          <span class="im-copy"><span class="im-head"><strong><i v-if="m.unread" class="im-dot" aria-label="未读"/>{{m.important?'原主更新了还书地址':'对方愿意继续等待'}}</strong><time>{{stamp(m.createdAt)}}</time></span>
          <template v-if="m.important">
            <span class="im-body">《{{m.title}}》 · 请按最新地址寄回。{{m.reroute?'如书已寄出，请留意快递改派。':''}}</span>
            <span v-if="m.address" class="im-body">当次地址　{{addressText(m.address)}}</span>
            <span class="im-flag"><Glyph :name="m.unread?'pin':'check'" :size="14"/>{{m.unread?'待确认':'已知悉'}}</span>
          </template>
          <span v-else class="im-body">《{{m.title}}》 · {{m.sender}} 愿意继续等待，请尽快寄出。</span>
          <span v-if="!books[m.bookNo]" class="im-gone">图书已移除</span></span>
          <Glyph name="right"/>
        </button>
        <button v-if="m.important&&m.unread" class="im-ack" :disabled="busy" @click="read(m,true)">已知悉</button>
      </li>
    </ol>
    <div v-else class="im-empty"><Glyph name="mail" :size="40"/><h2>{{list.length?'消息都读完了':'暂时没有消息'}}</h2>
      <button v-if="list.length" class="pill outline" @click="filter=false">查看全部消息</button>
      <NuxtLink v-else class="pill outline" to="/library">去逛书库</NuxtLink>
    </div>
  </section></main>
</template>
