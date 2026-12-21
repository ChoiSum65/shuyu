<script setup lang="ts">
import type {Inbox} from '@shuyu/client-core'
const {api,refresh}=useAccount()
type Reminder={cycleId:string,bookNo:string,title:string,count:number,reroute:boolean}
const pending=ref<Reminder[]>([])
let seq=0
async function load(){
  const ticket=++seq
  if(document.hidden)return
  try{
    const items=await api<Inbox>('me/messages')
    if(ticket!==seq)return
    const groups=new Map<string,Reminder>()
    for(const {cycleId,bookNo,title,important,unread,reroute} of items){
      if(!cycleId||!important||!unread)continue
      const entry=groups.get(cycleId)||{cycleId,bookNo,title,count:0,reroute:false}
      entry.count++
      entry.reroute ||= reroute
      groups.set(cycleId,entry)
    }
    pending.value=[...groups.values()]
    await refresh()
  }catch{pending.value=[]}
}
onMounted(()=>{void load();document.addEventListener('visibilitychange',load)})
onBeforeUnmount(()=>{seq++;document.removeEventListener('visibilitychange',load)})
</script>
<template>
  <aside v-if="pending.length" class="return-notice">
    <NuxtLink v-for="m in pending" :key="m.cycleId" :to="'/transfers/'+m.cycleId+'?book='+m.bookNo" class="container">
      <Glyph name="pin" :size="18"/>
      <span>《{{m.title}}》原主更新了还书地址，请按最新地址寄回。{{m.reroute?'如书已寄出，请留意快递改派。':''}}</span>
      <b>{{m.count}} 条待确认<Glyph name="right" :size="14"/></b>
    </NuxtLink>
  </aside>
</template>
<style scoped>
.return-notice{background:#fff3df;color:#85511a;font-size:14px;line-height:1.65}
.return-notice a,.return-notice b{display:flex;gap:6px;align-items:center}
.return-notice a{padding-block:12px}
.return-notice a+a{border-top:1px solid #ecdec5}
.return-notice b,.return-notice svg{flex:none}
.return-notice b{margin-left:auto;font-weight:600}
@media(max-width:630px){.return-notice{font-size:13px}}
</style>
