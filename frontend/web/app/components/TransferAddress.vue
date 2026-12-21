<script setup lang="ts">
import type {Book,Address,Addresses,Transfer,Candidate,Preview,Context} from '@shuyu/client-core'
const props=defineProps<{no:string,cycle?:string}>()
const {user,api,toast,epoch,refresh}=useAccount()
const {refreshRelations,rememberBook}=useReading()
const route=useRoute()
const book=ref<Book>(),transfer=ref<Transfer>(),candidate=ref<Candidate|null>()
const selected=ref<Address>(),picker=ref(false)
const question=ref<'withdraw'|'decline'|'exit'|''>('')
const error=ref(''),busy=ref(false),loading=ref(true),origin=ref('')
const sender=computed(()=>transfer.value?.sender||user.value)
const recipient=computed(()=>transfer.value?.recipient||candidate.value?.reader)
const loan=computed(()=>book.value?.mode==='LOAN')
const kind=computed(()=>loan.value?'借阅':'传递')
const reading=computed(()=>!transfer.value&&book.value?.publicStatus==='DRIFT_READING')
const returning=computed(()=>transfer.value?.phase==='AWAITING_RETURN'||transfer.value?.phase==='RETURN_IN_TRANSIT')
const steps=computed(()=>returning.value?['发起归还','交付','原主签收']:['发出邀请','接受邀请','交付','签收'])
const draft=ref({leg:'',tracking:''})
const done=computed(()=>returning.value?(transfer.value?.delivery?2:1):reading.value||transfer.value?.phase==='ON_LOAN'?4:!transfer.value?0:transfer.value.phase==='INVITED'?1:transfer.value.delivery?3:2)
const receiving=computed(()=>transfer.value?.phase==='INVITED'&&!transfer.value.sending)
const pickingReturn=computed(()=>loan.value&&!receiving.value)
const no=computed(()=>book.value?.bookNo||props.no)
const detail=computed(()=>no.value?'/books/'+no.value:'/')
const from=computed(()=>origin.value==='/'?'首页':origin.value.startsWith('/shelf')?'我的书架':origin.value.startsWith('/messages')?'消息中心':origin.value==='/me'?'个人主页':'书籍详情')
const title=computed(()=>{
  const t=transfer.value
  if(!t)return candidate.value?'选择下一位读者':'等待新的读者'
  if(done.value===1)return t.sending?'等待 '+t.recipient.name+' 回应':t.sender.name+' 邀请你'+(loan.value?'借阅':'接书')
  return t.sending?'准备寄给 '+t.recipient.name:'等待 '+t.sender.name+' 寄出'
})
useHead({title:()=>kind.value+'详情 · 书屿'})
let serial=0
let priorAddress:string|undefined
let active=true
const schedule=useDeadline(()=>void load())
function back(){
  if(origin.value&&history.state?.back===origin.value)history.back()
  else void navigateTo(origin.value||detail.value)
}
async function redirect(message:string,where=detail.value){
  await navigateTo(where,{replace:true})
  toast(message)
}
function reset(){
  selected.value=undefined
  picker.value=false
  question.value=''
  transfer.value=undefined
  candidate.value=undefined
}
async function load(){
  if(!active||document.hidden)return
  const seq=++serial
  loading.value=true
  const last=selected.value?.id??priorAddress
  priorAddress=undefined
  reset()
  error.value=''
  try{
    let t:Transfer|undefined
    if(props.cycle){
      t=await api<Transfer>('cycles/'+props.cycle)
      if(seq!==serial)return
    }
    const number=t?.bookNo||props.no
    if(!/^B\d{8}$/.test(number))return redirect('找不到这册书','/')
    const [b,c]=await Promise.all([$fetch<Book>('/api/v1/books/'+number),api<Context>('me/books/'+number+'/context')])
    if(seq!==serial)return
    book.value=b
    if(!t&&c.cycleId)return redirect('请查看本次交接',flowPath(number,c))
    if(!t&&(c.action!=='MANAGE'||(!b.publicStatus.endsWith('_READY')&&!reading.value)))return redirect('当前没有可办理的交接')
    if(t&&c.cycleId!==t.cycleId)return redirect('传递状态已更新，请查看最新进度')
    if(!t&&!reading.value){
      const preview=await api<Preview>('books/'+number+'/candidates')
      if(seq!==serial)return
      candidate.value=preview.candidate
    }
    transfer.value=t
    schedule(t?.respondBy,t?.serverTime)
    if((!t&&b.mode==='LOAN')||(t?.phase==='INVITED'&&!t.sending)){
      const list=await api<Addresses>('me/addresses')
      if(seq!==serial)return
      selected.value=last?list.items.find(a=>a.id===last):list.items.find(a=>a.primary)
      if(last&&!selected.value)error.value='地址已失效，请重新选择'
    }
  }catch(e){
    if(seq!==serial)return
    const status=(e as {statusCode?:number}).statusCode
    if(status===404)return redirect('找不到这册书','/')
    if(status===403||status===409)return redirect(failure(e).message)
    error.value=failure(e).message
  }finally{if(seq===serial)loading.value=false}
}
function visible(){
  if(document.hidden){serial++;loading.value=true;priorAddress=selected.value?.id;reset()}
  else void load()
}
onMounted(()=>{
  origin.value=safePath(history.state?.back,'')
  if(origin.value.includes('/transfer')||origin.value.startsWith('/login'))origin.value=''
  void load()
  document.addEventListener('visibilitychange',visible)
})
onBeforeUnmount(()=>{active=false;serial++;reset();document.removeEventListener('visibilitychange',visible)})
async function run(fn:()=>Promise<void>){
  if(busy.value||loading.value)return
  busy.value=true
  error.value=''
  const identity=epoch.value
  try{
    await fn()
  }catch(e){
    if(!active||identity!==epoch.value)return
    const status=(e as {statusCode?:number}).statusCode
    question.value=''
    // A lost write response may already have committed. Read the cycle before offering a retry.
    const issue=(e as {data?:{code:string}}).data
    if(issue?.code==='TRACKING_USED'||status===422&&transfer.value?.legId){
      error.value=failure(e).message
      return
    }
    if(status!==401){
      await load()
      await refreshRelations()
    }
    if(active&&identity===epoch.value)error.value=failure(e).message
  }finally{busy.value=false}
}
function move(skip:boolean){
  return run(async()=>{
    const last=candidate.value
    const query=last&&skip?'?after='+last.entryId+'&previous='+last.position:''
    const preview=await api<Preview>('books/'+no.value+'/candidates'+query)
    candidate.value=preview.candidate
  })
}
function invite(){
  const person=candidate.value
  if(!person)return
  return run(async()=>{
    const t=await api<Transfer>('books/'+no.value+'/cycles','POST',{entryId:person.entryId,position:person.position,
      revision:person.revision,addressId:loan.value?selected.value?.id:undefined})
    await refreshRelations()
    if(active)await redirect('已向 '+t.recipient.name+' 发出邀请','/transfers/'+t.cycleId+'?book='+t.bookNo)
  })
}
function select(a:Address){
  picker.value=false
  if(!transfer.value||receiving.value){selected.value=a;error.value='';return}
  return run(async()=>{
    transfer.value=await api<Transfer>('cycles/'+transfer.value!.cycleId+'/return-address','PUT',{addressId:a.id})
    toast('已更新归还地址')
  })
}
function accept(){
  if(!selected.value||!receiving.value)return
  return run(async()=>{
    const t=await api<Transfer>('cycles/'+props.cycle+'/accept','POST',{addressId:selected.value!.id})
    if(!active||document.hidden)return
    transfer.value=t
    schedule()
    selected.value=undefined
    await refreshRelations()
    toast('已接受，等待寄出')
  })
}
function updated(t:Transfer){
  transfer.value=t
  void refreshRelations()
}
function startReturn(){
  return run(async()=>{
    updated(await api<Transfer>('cycles/'+props.cycle+'/return','POST',{}))
    toast('已发起归还，请核对归还地址')
  })
}
function acknowledge(id:string){
  return run(async()=>{
    await api('me/messages/'+id+'/acknowledge','POST',{})
    const item=transfer.value?.changes.find(m=>m.id===id)
    if(item)item.unread=false
    await refresh()
  })
}
async function received(){
  await refreshRelations()
  if(active&&loan.value){
    if(returning.value)return redirect('已收回图书，可以再次借出')
    await load()
    toast('已收到，借阅结束后请归还给原主')
    return
  }
  if(active)await redirect('已收到，已移入「我的书」','/books/'+no.value+'/transfer')
}
function finish(){
  return run(async()=>{
    await api('books/'+no.value+'/finish','POST',{station:book.value!.stations.length})
    await Promise.all([refreshRelations(),load()])
    if(!active)return
    if(candidate.value)toast('已读完，可以邀请下一位读者了')
    else await redirect('已读完，等待新的读者排队')
  })
}
function end(){
  const action=question.value
  if(!action)return
  return run(async()=>{
    await api('cycles/'+props.cycle+'/'+action,'POST',{})
    reset()
    await refreshRelations()
    if(active)await redirect(action==='withdraw'?'已撤回，对方的排队位置已保留':'已退出排队，想读名额已释放')
  })
}
</script>
<template>
  <section class="tx-page">
    <div class="tx-nav"><button @click="back"><Glyph name="back" :size="17"/>返回{{from}}</button><span v-if="user"><Face :index="user.avatar" style="--av:27px"/>{{user.name}}</span></div>
    <h1>{{kind}}详情</h1>
    <div v-if="loading" class="blank" role="status">正在核对交接进度…</div>
    <div v-else-if="!book||!sender||(!reading&&!transfer&&candidate===undefined)" class="blank"><p>{{error}}</p><button class="pill outline" @click="load">重新加载</button></div>
    <div v-else class="tx-sheet">
      <aside>
        <NuxtLink class="tx-book" :to="detail" @click="rememberBook(no)">
          <BookCover :book="book"/><span><span class="mode" :class="{loan}">{{loan?'借阅':'漂流'}}</span><strong>{{book.title}}</strong><small>{{book.author}}</small></span><Glyph name="right" :size="16"/>
        </NuxtLink>
        <div v-if="recipient" class="tx-pair"><FlowPerson :reader="sender"/><i><Glyph name="arrow" :size="24"/></i><FlowPerson :reader="recipient"/></div>
        <ol class="tx-steps"><li v-for="(label,i) in steps" :key="label" :class="{done:i<done,now:i===done}" :aria-current="i===done?'step':undefined">
          <b><Glyph v-if="i<done" name="check" :size="13"/><template v-else>{{i+1}}</template></b>{{label}}
        </li></ol>
      </aside>
      <section class="tx-action">
        <template v-if="reading">
          <h2>正在阅读</h2>
          <p class="tx-desc">{{book.queueSize?'还有 '+book.queueSize+' 位读者想读这本书。看完后，可以邀请下一位接力。':'看完后，这本书可以继续等待读者排队。'}}</p>
          <p class="tx-tip">下一位读者签收后，这一程才会结束。你可以在「曾经接过」查看后续旅程。</p>
          <div class="tx-error" role="alert">{{error}}</div>
          <div class="tx-commands"><button class="pill solid" :disabled="busy" @click="finish">看完了<Glyph name="arrow"/></button></div>
        </template>
        <template v-else-if="transfer?.phase==='ON_LOAN'">
          <h2>{{transfer.owner?transfer.recipient.name+' 正在借阅':'借阅中'}}</h2>
          <p class="tx-desc">{{transfer.owner?'请保持归还地址有效。更换后，借阅人会收到地址更新提醒。':'看完后，将书还给 '+transfer.sender.name+'。发起归还后，请填写寄回的快递单号或选择当面交付。'}}</p>
          <AddressChanges :items="transfer.changes" :busy="busy" @ack="acknowledge"/>
          <p v-if="!transfer.returnAddress&&!transfer.owner" class="tx-alert">请等待原主补充归还地址</p>
          <FlowAddress v-else :item="transfer.returnAddress" :label="transfer.owner?'我的归还地址':transfer.changes.length?'当前归还地址':'归还地址'" :choose="transfer.owner" :disabled="busy" @open="picker=true"/>
          <div class="tx-error" role="alert">{{error}}</div>
          <div class="tx-commands">
            <NuxtLink v-if="transfer.owner" class="pill outline" :to="detail">查看书籍详情</NuxtLink>
            <button v-else class="pill solid" :disabled="busy||!transfer.returnAddress" @click="startReturn">发起归还<Glyph name="arrow"/></button>
          </div>
        </template>
        <DispatchPanel v-else-if="transfer&&transfer.phase!=='INVITED'" v-model:draft="draft" :returning="returning" :transfer="transfer" :error="error" :busy="busy"
          @run="run" @end="question=$event" @clear="error=''" @reload="load" @updated="updated" @received="received">
          <AddressChanges :items="transfer.changes" :busy="busy" @ack="acknowledge"/>
          <FlowAddress v-if="!returning" :label="transfer.sending?'收件信息':'本次收件地址'" :item="transfer.outbound"/>
          <FlowAddress v-if="transfer.returnAddress" :item="transfer.returnAddress" :label="transfer.owner?'我的归还地址':transfer.changes.length?'当前归还地址':'归还地址'" :choose="transfer.owner" :disabled="busy" @open="picker=true"/>
        </DispatchPanel>
        <template v-else>
        <div v-if="transfer" class="tx-due"><Glyph name="clock" :size="15"/>{{flowTime(transfer.respondBy||transfer.dispatchBy)}} 前{{done===1?'回应':'寄出'}}</div>
        <h2>{{title}}</h2>
        <template v-if="!transfer">
          <template v-if="candidate">
            <p class="tx-desc">共有 {{candidate.total}} 位读者排队。邀请发出后，对方有 48 小时回应。</p>
            <div class="tx-reader"><FlowPerson :reader="candidate.reader"/><span>第 {{candidate.position}} 位</span>
              <button v-if="candidate.position<candidate.total" class="text-link" :disabled="busy" @click="move(true)">跳过这位</button>
              <button v-if="candidate.position>1" class="text-link" :disabled="busy" @click="move(false)">回到队首</button>
            </div>
            <p v-if="candidate.total>1" class="tx-tip">本次跳过的读者将保留原来的排队位置。</p>
            <FlowAddress v-if="loan" label="归还地址" :item="selected" choose :disabled="busy" @open="picker=true"/>
          </template>
          <p v-else class="tx-desc">还没有人排队，这本书会继续在书库等待读者。</p>
        </template>
        <template v-else-if="receiving">
          <p class="tx-desc">接受后，寄出人将看到本次收件信息。{{loan?'读完后请归还给原主。':'看完后，请继续传给下一位读者。'}}</p>
          <FlowAddress label="我的收件地址" :item="selected" choose :disabled="busy" @open="picker=true"/>
          <div v-if="transfer.block" class="tx-alert">{{blockMessage(transfer.block,transfer.graceUntil)}}
            <NuxtLink v-if="['FIRST_BOOK','PAUSED'].includes(transfer.block)" class="text-link" to="/publish">放一本书</NuxtLink>
            <NuxtLink v-if="transfer.block==='FULL'" class="text-link" to="/shelf/waiting">去我的书架</NuxtLink>
          </div>
        </template>
        <p v-else class="tx-desc">邀请已发出。对方接受后，你就可以查看收件地址。</p>
        <FlowAddress v-if="transfer?.sending&&loan" label="我的归还地址" :item="transfer.returnAddress" choose :disabled="busy" @open="picker=true"/>
        <div class="tx-error" role="alert">{{error}}</div>
        <div class="tx-commands">
          <button v-if="candidate" class="pill solid" :disabled="busy||loan&&!selected" @click="invite">{{loan?'发起借出':'发起传递'}}<Glyph name="arrow" :size="17"/></button>
          <template v-else-if="receiving">
            <button class="pill solid" :disabled="busy||!selected||!!transfer?.block" @click="accept">{{loan?'接受借阅':'接受传递'}}<Glyph name="arrow" :size="17"/></button>
            <button class="text-link" :disabled="busy" @click="question='decline'">放弃并退出排队</button>
          </template>
          <button v-else-if="transfer?.sending" class="text-link" :disabled="busy" @click="question='withdraw'">{{done===1?'撤回邀请':'撤回传递'}}</button>
          <NuxtLink v-else class="pill outline" :to="detail">查看书籍详情</NuxtLink>
        </div>
        </template>
        <p v-if="transfer" class="tx-foot">邮费由双方自行协商，平台不经手资金。</p>
      </section>
    </div>
    <AddressBook v-if="picker" picker :purpose="pickingReturn?'选择归还地址':'选择收件地址'" :selected="selected?.id" @close="picker=false" @select="select"/>
    <Sheet v-if="question" :locked="busy" :title="question==='withdraw'?'撤回这次传递？':question==='exit'?'退出本次传递？':'退出这次排队？'" @close="question=''">
      <p class="message">{{question==='withdraw'?'对方的排队位置会保留，你可以重新发出邀请。':'你会释放一个想读名额。下次加入需从队尾开始。'}}</p>
      <div class="modal-actions"><button class="pill outline" :disabled="busy" @click="question=''">取消</button><button class="pill solid" :disabled="busy" @click="end">{{question==='withdraw'?'确认撤回':'确认退出'}}</button></div>
    </Sheet>
  </section>
</template>
<style scoped>
.tx-alert .text-link{margin-left:5px}
.tx-address+ .tx-address{margin-top:12px}
</style>
