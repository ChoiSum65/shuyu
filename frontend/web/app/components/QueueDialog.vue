<script setup lang="ts">
import type {Book,Context,Position} from '@shuyu/client-core'
const props=defineProps<{book:Book,leave?:boolean}>()
const emit=defineEmits<{close:[],changed:[]}>()
const {api,toast}=useAccount()
const {refreshRelations}=useReading()
const context=ref<Context>()
const no=props.book.bookNo
const current=ref(props.book)
const working=ref(false)
const error=ref('')
const reason=computed(()=>props.leave?'':context.value?.block)
const guide=computed(()=>['FIRST_BOOK','PAUSED'].includes(reason.value||''))
const title=computed(()=>!context.value?'核对排队信息':props.leave?'要退出排队吗？':guide.value?(reason.value==='PAUSED'?'排队资格已暂停':'先放一本书'):
  reason.value==='NEGATIVE'?'珍藏资格不足':reason.value==='FULL'?'想读名额已满':'加入想读队列')
async function preview(){
  context.value=undefined
  error.value=''
  try{
    const [c,b]=await Promise.all([api<Context>('me/books/'+no+'/context'),$fetch<Book>('/api/v1/books/'+no)])
    if(props.leave?c.action!=='POSITION':c.action!=='VIEW'||c.ownCopy||!isLive(b)){
      toast(c.action==='POSITION'?'你已排在第 '+c.queuePosition+' 位':'书籍状态已更新，请查看最新进度')
      emit('changed')
      return
    }
    context.value=c
    current.value=b
  }catch(e){error.value=failure(e).message}
}
onMounted(preview)
async function commit(){
  if(working.value||!context.value||reason.value)return
  working.value=true
  error.value=''
  try{
    let message='已退出排队，想读名额已释放'
    const path='books/'+no+'/queue/me'
    if(props.leave)await api(path+'?entryId='+context.value.entryId,'DELETE')
    else {
      const {position}=await api<Position>(path,'POST',{})
      message='已加入想读队列，你排在第 '+position+' 位'
    }
    await refreshRelations()
    toast(message)
    emit('changed')
  }catch(e){
    const p=failure(e)
    await Promise.all([preview(),refreshRelations()])
    error.value=p.message
  }finally{working.value=false}
}
</script>
<template>
  <Sheet :title="title" :locked="working" @close="emit('close')">
    <template v-if="context">
      <p v-if="leave" class="message">你在《{{book.title}}》排第 {{context.queuePosition}} 位。退出后会释放一个名额，再次加入需要从队尾开始。</p>
      <p v-else-if="reason" class="message">{{blockMessage(reason,context.graceUntil)}}</p>
      <template v-else>
        <div class="confirm-book" :style="tint(current)"><BookCover :book="current"/><div><h3>{{current.title}}</h3><small>{{current.author}}</small>
          <p>{{current.queueSize?'预计加入后排在第 '+(current.queueSize+1)+' 位':'你将是第一位排队的读者'}}</p></div>
        </div>
        <p class="message">{{current.mode==='DRIFT'?'读完请将这本书传给下一位读者。':'借阅结束后，请将书寄还给放书人。'}}邮费由你与持有人自行协商，可到付或转账，平台不经手资金。</p>
      </template>
    </template>
    <p v-if="error" class="tx-error" role="alert">{{error}}</p>
    <div class="modal-actions">
      <button class="pill outline" :disabled="working" @click="emit('close')">取消</button>
      <button v-if="!context" class="pill solid" :disabled="!error" @click="preview">{{error?'重试':'正在核对…'}}</button>
      <NuxtLink v-else-if="guide" class="pill solid" :to="'/publish?resume='+no">放一本书</NuxtLink>
      <NuxtLink v-else-if="reason" class="pill solid" to="/shelf/waiting">去我的书架</NuxtLink>
      <button v-else class="pill solid" :disabled="working" @click="commit">{{working?'提交中…':leave?'确认退出':'确认加入'}}</button>
    </div>
  </Sheet>
</template>
<style scoped>
.confirm-book{display:flex;align-items:center}
.confirm-book small{color:var(--muted)}
</style>
