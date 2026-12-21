<script setup lang="ts">
import {statusLabel,type Book} from '@shuyu/client-core'
const props=defineProps<{book:Book,personal?:boolean}>()
const {contexts}=useReading()
const c=computed(()=>props.personal?contexts.value[props.book.bookNo]:undefined)
const label=computed(()=>{
  const loanLabels={BORROWING:'借阅中',LENDING:'已借出',WAIT_RETURN:'待对方寄回',SEND_BACK:'待寄回',TRACK_RETURN:'等待原主签收',RECEIVE_RETURN:'待签收'}
  const action=c.value?.action
  if(action&&action in loanLabels)return loanLabels[action as keyof typeof loanLabels]
  if(c.value?.action==='RECEIVE')return '待签收'
  if(c.value?.action==='TRACK')return '等待对方签收'
  if(c.value?.action==='DISPATCH')return '待寄出'
  if(c.value?.action==='WAIT_DISPATCH')return '待对方寄出'
  if(c.value?.action==='RESPOND')return '待接受'
  if(c.value?.action==='PROGRESS')return '等待回应'
  if(c.value?.queuePosition)return '排队第 '+c.value.queuePosition+' 位'
  return statusLabel[props.book.publicStatus]
})
</script>
<template><span class="status" :class="book.publicStatus==='UNLISTED'?'retired':book.publicStatus==='TREASURED'?'kept':c?.queuePosition?'joined':book.publicStatus.endsWith('READY')?'ready':book.publicStatus.endsWith('READING')||book.publicStatus==='LOAN_OUT'?'reading':isLive(book)?'transit':''">{{ label }}</span></template>
