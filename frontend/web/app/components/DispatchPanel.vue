<script setup lang="ts">
import type {Transfer} from '@shuyu/client-core'
const props=defineProps<{transfer:Transfer,returning:boolean,busy:boolean,error:string}>()
const emit=defineEmits<{run:[fn:()=>Promise<void>],updated:[value:Transfer],received:[],end:[action:'withdraw'|'exit'],clear:[],reload:[]}>()
const {api,toast}=useAccount()
const t=computed(()=>props.transfer)
const d=computed(()=>t.value.delivery)
const due=computed(()=>!!t.value.dispatchBy&&Date.parse(t.value.dispatchBy)<=Date.parse(t.value.serverTime))
const locked=computed(()=>!!d.value?.tracking&&Date.parse(d.value.manualAt)>Date.parse(t.value.serverTime))
const editing=ref(false),confirming=ref(false)
const method=ref<'EXPRESS'|'IN_PERSON'>('EXPRESS')
const draft=defineModel<{leg:string,tracking:string}>('draft',{required:true})
const number=computed({
  get:()=>draft.value.leg===t.value.legId?draft.value.tracking:'',
  set:tracking=>{draft.value={leg:t.value.legId||'',tracking}}
})
const form=computed(()=>t.value.sending&&(!d.value||editing.value))
const title=computed(()=>{
  if(editing.value)return '修改交付信息'
  if(d.value)return t.value.sending?'等待 '+t.value.recipient.name+' 签收':d.value.tracking?'图书已寄出':'图书已当面交付'
  if(props.returning)return t.value.sending?'寄回图书':'等待 '+t.value.sender.name+' 寄回'
  if(t.value.sending)return '准备寄给 '+t.value.recipient.name
  return due.value?'已等待 5 天':'等待 '+t.value.sender.name+' 寄出'
})
const schedule=useDeadline(()=>emit('reload'))
watch(t,value=>{
  const shipment=value.delivery
  schedule(shipment?(locked.value&&Date.parse(shipment.manualAt)<Date.parse(shipment.autoAt)?shipment.manualAt:shipment.autoAt):value.dispatchBy,value.serverTime)
},{immediate:true})
const packing='请确认书内没有夹带现金、证件、卡片等任何物品。建议采用防水、防压包装。'
const reminded=useState<string[]>('packingReminders',()=>[])
onMounted(()=>{
  const id=t.value.legId
  if(form.value&&id&&!reminded.value.includes(id)){
    toast(packing)
    reminded.value.push(id)
  }
})
function edit(on:boolean){
  emit('clear')
  editing.value=on
  method.value=d.value?.method||'EXPRESS'
  number.value=d.value?.tracking||''
}
function submit(){
  const change=editing.value
  const input={method:method.value,tracking:method.value==='EXPRESS'?number.value:undefined,revision:d.value?.revision,addressVersion:props.returning?t.value.addressVersion:undefined}
  emit('run',async()=>{
    const result=await api<Transfer>('legs/'+t.value.legId+(change?'/delivery':'/dispatch'),change?'PATCH':'POST',input)
    number.value=''
    editing.value=false
    emit('updated',result)
    toast(change?'已修改交付信息':result.delivery?.tracking?'已确认寄出':'已当面交付')
  })
}
function waitLonger(){
  emit('run',async()=>{
    await api('cycles/'+t.value.cycleId+'/wait','POST',{})
    emit('updated',{...t.value,waiting:true})
    toast('已选择继续等待')
  })
}
function receive(){
  const revision=d.value?.revision
  confirming.value=false
  emit('run',async()=>{
    await api('legs/'+t.value.legId+'/confirm','POST',{revision})
    emit('received')
  })
}
</script>
<template>
  <div v-if="d||!returning" class="tx-due"><Glyph name="clock" :size="15"/>{{d?flowTime(d.autoAt)+' 自动签收':due?'已超过 5 天寄出期':flowTime(t.dispatchBy)+' 前寄出'}}</div>
  <h2>{{title}}</h2>
  <p v-if="d" class="tx-desc">{{t.sending?'签收前可更正交付信息，自动签收时间不变。':locked?'快递填单满 24 小时后可确认，最早 '+flowTime(d.manualAt)+'。':returning?'请核对实物。确认收到后，这本书可以再次借出。':'请先核对实物，确认收到后这本书将移入「我的书」。'}}</p>
  <p v-else-if="returning" class="tx-desc">{{t.sending?'请按下方最新归还地址寄回，或与原主约好当面交付。':'借阅人已发起归还，请确认下方地址仍可收件。'}}</p>
  <p v-else-if="t.waiting" class="tx-alert">{{t.sending?'对方愿意继续等待，请尽快寄出。':'已通知对方你愿意继续等待。对方寄出前，你仍可随时退出。'}}</p>
  <p v-else class="tx-desc">{{t.sending?'对方已接受，请核对本次收件资料。交付前仍可撤回，撤回后对方保留原排位。':due?'对方还没有交付。你可以继续等待或退出，稍后再决定也可以。':'接受后 5 天内不能退出。若到期仍未交付，你可以继续等待或退出。'}}</p>
  <slot/>
  <form v-if="form" id="delivery" class="tx-delivery" @submit.prevent="submit" @input="emit('clear')">
    <div><label><input v-model="method" type="radio" value="EXPRESS" name="delivery"/>寄快递</label>
      <label><input v-model="method" type="radio" value="IN_PERSON" name="delivery"/>当面交付</label></div>
    <input v-if="method==='EXPRESS'" id="tx-number" v-model="number" autocomplete="off" placeholder="填写快递单号" aria-label="填写快递单号" :aria-invalid="!!error"/>
    <p class="tx-tip">{{editing?'更正后按首次交付时间计算 15 天自动签收。':method==='EXPRESS'?'请在实际寄出后提交。快递单号为 8–22 位字母或数字。':'请在当面交书后提交，对方可以立即确认收到。'}}</p>
  </form>
  <div v-else-if="d" class="tx-way">
    <div><Glyph name="mail" :size="17"/><b>{{d.tracking?'快递单号':'当面交付'}}</b><button v-if="t.sending" class="text-link" @click="edit(true)">修改交付信息</button></div>
    <strong v-if="d.tracking">{{d.tracking}}</strong><p>{{flowTime(d.deliveredAt)}} 已交付</p>
  </div>
  <div class="tx-error" role="alert">{{error}}</div>
  <div class="tx-commands">
    <template v-if="form">
      <button form="delivery" class="pill solid" :disabled="busy">{{editing?'保存修改':method==='EXPRESS'?'确认寄出':'已当面交付'}}<Glyph name="arrow"/></button>
      <button v-if="editing||!returning" class="text-link" :disabled="busy" @click="editing?edit(false):emit('end','withdraw')">{{editing?'取消修改':'撤回传递'}}</button>
    </template>
    <button v-else-if="d&&!t.sending" class="pill solid" :disabled="busy||locked" @click="confirming=true">确认收到</button>
    <template v-else-if="!d&&due">
      <button v-if="!t.waiting" class="pill solid" :disabled="busy" @click="waitLonger">继续等待</button>
      <button class="text-link" :disabled="busy" @click="emit('end','exit')">退出本次传递</button>
    </template>
    <NuxtLink v-else class="pill outline" :to="'/books/'+t.bookNo">查看书籍详情</NuxtLink>
  </div>
  <Sheet v-if="confirming" title="已经收到书了吗？" @close="confirming=false">
    <p class="message">确认后，书籍的持有人将变更为你。请先检查收到的书。</p>
    <div class="modal-actions"><button class="pill outline" @click="confirming=false">取消</button><button class="pill solid" @click="receive">确认收到</button></div>
  </Sheet>
</template>
