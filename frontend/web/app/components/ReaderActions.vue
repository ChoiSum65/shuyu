<script setup lang="ts">
import type {Context,Book} from '@shuyu/client-core'
const props=defineProps<{context:Context,book:Book,restore?:boolean}>()
const emit=defineEmits<{restore:[],queue:[],log:[],want:[],leave:[]}>()
const {login}=useReading()
const no=props.book.bookNo
const action=computed(()=>props.context.action)
const labels:Record<Context['action'],string>={
  BORROWING:'你正在借阅这本书',LENDING:'已借出，等待归还',WAIT_RETURN:'对方已发起归还',SEND_BACK:'已发起归还，请核对归还地址',TRACK_RETURN:'已交付，等待原主签收',RECEIVE_RETURN:'图书已交付，请核对实物后签收',
  LOGIN:'登录后可参与漂流',PROGRESS:'已发出邀请，等待对方回应',MANAGE:'你正在持有这本书',
  RESPOND:'你收到了一份传递邀请',POSITION:'你在想读队列中',EXPIRED:'这次邀请已过期',
  TRACK:'已交付，等待对方签收',RECEIVE:'已交付，请核对实物后确认收到',VIEW:'',ARCHIVE:'这段旅程已结束',DISPATCH:'对方已接受，准备寄出',WAIT_DISPATCH:'已接受，等待对方寄出'
}
const ready=computed(()=>props.book.publicStatus.endsWith('_READY'))
const loan=props.book.mode==='LOAN'
const mayJoin=computed(()=>!props.context.ownCopy&&['LOGIN','VIEW'].includes(action.value))
const progress=computed(()=>{
  const c=props.context
  if(action.value==='RESPOND')return '查看邀请'
  if(action.value==='BORROWING')return '归还图书'
  if(action.value==='SEND_BACK')return '寄回图书'
  if(action.value==='TRACK_RETURN')return '查看传递详情'
  if(loan)return '查看借阅详情'
  if(action.value==='DISPATCH')return '填写寄出信息'
  if(action.value==='RECEIVE')return '查看签收'
  if(action.value==='WAIT_DISPATCH')return c.dispatchBy&&c.serverTime&&Date.parse(c.dispatchBy)<=Date.parse(c.serverTime)?'查看逾期传递':'查看寄送进度'
  return '查看传递详情'
})
</script>
<template>
  <div class="volume-actions">
    <button v-if="restore" class="pill solid" @click="emit('restore')"><Glyph name="swap"/>重新上架</button>
    <button v-else-if="mayJoin" class="pill solid" @click="action==='LOGIN'?login(no,'join'):emit('want')"><Glyph name="heart" :size="20"/>我想读</button>
    <NuxtLink v-else-if="context.cycleId" class="pill solid" :to="flowPath(no,context)">{{progress}}</NuxtLink>
    <NuxtLink v-else-if="action==='MANAGE'&&book.publicStatus==='DRIFT_READING'" class="pill solid" :to="flowPath(no)">看完了</NuxtLink>
    <button v-else-if="action==='POSITION'" class="pill owner" @click="emit('queue')">已排第 {{context.queuePosition}} 位</button>
    <template v-else-if="action==='MANAGE'&&ready">
      <NuxtLink v-if="book.queueSize" class="pill solid" :to="flowPath(no)">{{loan?'发起借出':'我要传递'}}<Glyph name="arrow" :size="16"/></NuxtLink>
      <button v-else class="pill owner" disabled>等待读者</button>
    </template>
    <button v-else class="pill owner" @click="emit('log')">查看{{loan?'借阅':'漂流'}}记录</button>
    <SaveMark :no="no" label/>
  </div>
  <p class="reader" aria-live="polite">{{restore?'重新上架后，排队从头开始。':action==='RESPOND'&&loan?'你收到了一份借阅邀请':labels[action]}}<span v-if="context.queuePosition"> · 第 {{context.queuePosition}} 位</span>
    <button v-if="action==='POSITION'" class="text-link" @click="emit('leave')">退出排队</button>
    <template v-if="context.respondBy"> · 请在 {{flowTime(context.respondBy)}} 前回应</template>
    <template v-else-if="context.dispatchBy"> · {{flowTime(context.dispatchBy)}} 前寄出</template>
    <template v-else-if="action==='MANAGE'&&ready&&!book.queueSize">，暂时没有人想读这本书</template>
    <template v-else-if="action==='VIEW'">{{context.ownCopy?'这是你放出的书。':context.block==='FIRST_BOOK'?'先放出一本书，就能加入想读队列。':loan?'借阅结束后，需将书寄还给放书人。':'读完后，请继续传给下一位读者。'}}</template>
  </p>
</template>
