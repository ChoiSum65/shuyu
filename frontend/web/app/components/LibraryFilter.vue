<script setup lang="ts">
import {statusLabel,type Estimate} from '@shuyu/client-core'
const props=defineProps<{values:Record<string,string>,cities:string[],noQueue:boolean}>()
const emit=defineEmits<{close:[],apply:[values:Record<string,string>]}>()
const defaults={mode:'ALL',status:'ACTIVE',city:''}
const draft=reactive({...defaults,mode:props.values.mode||'ALL',status:props.values.status||'ACTIVE',city:props.values.city||''})
const options=computed(()=>Object.entries({ACTIVE:'流转中',...(props.noQueue?{NO_QUEUE:'无人排队'}:{}),ALL:'全部状态',...statusLabel}).filter(([key])=>
  !(draft.mode==='LOAN'&&(key.startsWith('DRIFT')||key==='TREASURED')||draft.mode==='DRIFT'&&key.startsWith('LOAN'))))
const total=ref<number>()
const failed=ref(false)
watch(()=>draft.mode,()=>{if(!options.value.some(([key])=>key===draft.status))draft.status='ACTIVE'},{flush:'sync'})
watchEffect(onCleanup=>{
  const controller=new AbortController()
  onCleanup(()=>controller.abort())
  failed.value=false
  total.value=undefined
  $fetch<Estimate>('/api/v1/books/count',{query:{...props.values,...draft},signal:controller.signal,retry:0})
    .then(v=>{if(!controller.signal.aborted)total.value=v.total})
    .catch(()=>{if(!controller.signal.aborted)failed.value=true})
})
</script>
<template>
  <Sheet title="筛选图书" @close="emit('close')">
    <div class="filter-group"><p>流转方式</p><button v-for="(label,k) in {ALL:'不限',DRIFT:'漂流',LOAN:'借阅'}" :key="k" :aria-pressed="draft.mode===k" @click="draft.mode=k">{{label}}</button></div>
    <div class="filter-group"><p>当前状态</p><button v-for="[k,label] in options" :key="k" :aria-pressed="draft.status===k" @click="draft.status=k">{{label}}</button>
      <small v-if="draft.status==='NO_QUEUE'" class="filter-info">仍在流转且当前队列为零，可能正在阅读或借出。</small></div>
    <div class="filter-group"><label>所在城市<select v-model="draft.city"><option value="">全部城市</option><option v-for="c in cities" :key="c">{{c}}</option></select></label></div>
    <div class="modal-actions"><button class="pill outline" @click="Object.assign(draft,defaults)">重置</button>
      <button class="pill solid" :disabled="total==null&&!failed" @click="emit('apply',{...draft})">{{failed?'查看结果':total==null?'正在计算…':'查看 '+total+' 本书'}}</button>
    </div>
  </Sheet>
</template>
