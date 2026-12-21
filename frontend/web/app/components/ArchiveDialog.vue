<script setup lang="ts">
import type {ArchiveAction,ArchiveImpact,Book} from '@shuyu/client-core'
const props=defineProps<{no:string,action?:ArchiveAction}>()
const emit=defineEmits<{close:[],changed:[action?:ArchiveAction]}>()
const {api,epoch,toast,refresh}=useAccount()
const {refreshRelations}=useReading()
const path='me/books/'+props.no+'/archive'
const titles={
  UNLIST:['下架这本书？','确认下架','已下架，阅读日志已保留'],
  RESTORE:['重新上架这本书？','确认上架','已重新上架'],
  ANONYMIZE:['抹除我的痕迹？','确认抹除','已抹除痕迹，原记录已匿名'],
  DELETE:['永久删除这本书？','永久删除','已永久删除这本书']
} as const
const reasons=['书丢失了','书严重损坏，无法继续阅读','我不再想继续漂流了','其他']
const reason=ref(''),detail=ref(''),field=ref<HTMLTextAreaElement>()
const busy=ref(false),error=ref(''),stale=ref(false)
const impact=ref<ArchiveImpact>(),book=ref<Book>(),action=ref<ArchiveAction>()
const copy=computed(()=>action.value?titles[action.value]:null)
const other=computed(()=>reason.value==='其他')
const valid=computed(()=>!busy.value&&!!action.value&&(action.value!=='UNLIST'||!!reason.value&&(!other.value||!!detail.value.trim())))
const irreversible=computed(()=>action.value==='DELETE'||action.value==='ANONYMIZE')
const session=epoch.value
let active=true
onBeforeUnmount(()=>{active=false})
function outdated(){
  stale.value=true
  error.value='状态已更新，请重新确认'
}
async function load(){
  busy.value=true
  error.value=''
  try{
    const [preview,target]=await Promise.all([api<ArchiveImpact>(path),$fetch<Book>('/api/v1/books/'+props.no,{retry:0})])
    if(!active||session!==epoch.value)return
    const selected=props.action??preview.actions.find(a=>a==='DELETE'||a==='ANONYMIZE')
    if(!selected||!preview.actions.includes(selected))return outdated()
    action.value=selected
    impact.value=preview
    book.value=target
  }catch(e){error.value=failure(e).message}
  finally{busy.value=false}
}
onMounted(load)
function close(){
  if(stale.value)emit('changed')
  else emit('close')
}
async function submit(){
  if(!valid.value||!impact.value||!action.value||session!==epoch.value||stale.value)return
  const operation=action.value
  busy.value=true
  error.value=''
  try{
    await api(path,'POST',{action:operation,revision:impact.value.revision,
      reason:reason.value||undefined,detail:other.value?detail.value.trim():undefined})
    if(!active||session!==epoch.value)return
    await Promise.all([refresh(),refreshRelations()])
    if(!active||session!==epoch.value)return
    const channel=new BroadcastChannel('shuyu-session')
    channel.postMessage('archive')
    channel.close()
    toast(titles[operation][2])
    emit('changed',operation)
  }catch(e){
    const code=(e as {data?:{code:string}}).data?.code
    if(code==='ARCHIVE_CHANGED'||code==='BOOK_NOT_FOUND')return outdated()
    error.value=failure(e).message
    if(other.value)void nextTick(()=>field.value?.focus())
  }finally{busy.value=false}
}
</script>
<template>
  <Sheet :title="copy?.[0]||'核对书籍信息'" class="mx-dialog" :class="{'mx-erase-dialog':irreversible}" :locked="busy" @close="close">
    <form v-if="book && impact && copy && !stale" @submit.prevent="submit">
      <div class="confirm-book" :style="tint(book)">
        <BookCover :book="book"/><div><h3>{{book.title}}</h3><p>{{book.author}} · {{book.mode==='LOAN'?'借阅':'漂流'}}</p></div>
      </div>
      <template v-if="action==='UNLIST'">
        <p class="message">下架后停止流转，保留书籍档案和阅读日志。<template v-if="impact.queueSize">正在排队的 {{impact.queueSize}} 位读者将释放想读名额。</template></p>
        <fieldset :disabled="busy">
          <legend>下架原因<span>必选 · 所有人可见</span></legend>
          <label v-for="option in reasons" :key="option"><input v-model="reason" type="radio" name="reason" :value="option" @change="error=''"/>{{option}}</label>
          <textarea v-if="other" ref="field" v-model="detail" rows="2" placeholder="请填写原因，勿留联系方式（最多 100 字）" aria-label="其他下架原因" :aria-invalid="!!error" @input="error=''"/>
          <p v-if="error" class="mx-error" role="alert">{{error}}</p>
        </fieldset>
        <div class="mx-charge"><Glyph name="medal" :size="16"/>
          {{impact.owner?'不消耗珍藏资格':impact.credits<0?'已达资格下限，不再扣除':'扣除珍藏资格'}}
          <b>{{impact.credits===impact.after?'资格 '+impact.credits:impact.credits+' → '+impact.after}} 次</b>
        </div>
        <p v-if="impact.after<0" class="mx-warning">{{blockMessage('NEGATIVE')}}</p>
        <p v-if="impact.pause" class="mx-caution">这是你最后一本在架书。确认后暂时无法加入新队列或接受邀请。放一本书或恢复自己的书即可解除暂停。<template v-if="impact.waiting">已有排位保留 7 天。到期只保留队首和本次已选中的交接者。邀请仍须在原 48 小时内接受。</template></p>
      </template>
      <template v-else-if="action==='RESTORE'">
        <p class="message">这本书将回到书库，保留原编号和阅读日志。排队从头开始，已扣除的资格不返还。</p>
        <p v-if="impact.full" class="mx-warning">想读名额已满，请先释放一个名额再重新上架。</p>
      </template>
      <template v-else>
        <p v-if="action==='DELETE'" class="message">还没有其他人签收过这本书。继续后，整册档案、上架记录和书籍编号都会永久移除，无法恢复。关联收藏和消息一并清除，珍藏资格不变。</p>
        <p v-else class="message">你在这本书中的 {{impact.records}} 条记录将永久改为「某位读者」，并从你的书架、收藏和个人足迹中移除。留言、流转次数、排队顺序和其他读者的记录保留，珍藏资格不变。此操作无法撤销。</p>
        <p v-if="impact.loanOut" class="mx-warning">书仍在外借中。抹除后你仍是原主，需继续维护归还地址并办理收回。</p>
      </template>
      <p v-if="error&&action!=='UNLIST'" class="mx-error" role="alert">{{error}}</p>
      <div class="modal-actions">
        <button type="button" class="pill outline" :disabled="busy" @click="close">取消</button>
        <button class="pill solid" :disabled="!valid||action==='RESTORE'&&impact.full">{{copy[1]}}</button>
      </div>
    </form>
    <template v-else>
      <p class="message" role="status">{{error||'正在核对最新状态…'}}</p>
      <button v-if="error" class="pill outline" @click="stale?close():load()">{{stale?'返回查看':'重试'}}</button>
    </template>
  </Sheet>
</template>
