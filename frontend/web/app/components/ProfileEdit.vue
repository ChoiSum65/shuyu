<script setup lang="ts">
import type { Identity } from '@shuyu/client-core'
const props=defineProps<{reader:Identity}>()
const emit=defineEmits<{close:[],saved:[reader:Identity]}>()
const {api,broadcast,refresh,toast}=useAccount()
const faces=['读书的女孩','橘猫','戴眼镜的男孩','丸子头女孩','棒球帽男孩','微笑的女孩','白色小狗','戴帽子与眼镜的男孩','读书的男孩','黄衣女孩','黑猫','双辫女孩','红衣女孩','圆眼镜女孩','胡须男子','白兔']
const edit=reactive({name:props.reader.name,bio:props.reader.bio,avatar:props.reader.avatar})
const error=ref({field:'',message:''})
const busy=ref(false)
watch(edit,()=>{error.value={field:'',message:''}})
async function save(){
  if(busy.value)return
  busy.value=true
  try{
    const reader=await api<Identity>('me/profile','PATCH',edit)
    await refresh()
    broadcast()
    clearNuxtData(key=>key.includes('/readers/')||key.includes('/books/')||key.includes('/home'))
    emit('saved',reader)
    toast('资料已保存')
  }catch(e){
    error.value=failure(e)
    document.getElementById('rp-'+error.value.field)?.focus()
  }finally{busy.value=false}
}
</script>
<template>
<Sheet title="编辑资料" class="rp-dialog" :locked="busy" @close="emit('close')">
  <form novalidate @submit.prevent="save">
    <fieldset><legend>选择头像</legend><div class="rp-faces">
      <button v-for="(name,i) in faces" :key="name" type="button" :aria-label="name" :aria-pressed="i===edit.avatar" @click="edit.avatar=i"><Face :index="i"/><Glyph name="check" :size="14"/></button>
    </div></fieldset>
    <div class="rp-field"><label for="rp-name">昵称</label><small>{{ Array.from(edit.name.trim()).length }} / 12</small>
      <input id="rp-name" v-model="edit.name" :aria-invalid="error.field==='name'" required/>
      <p role="alert">{{ error.field==='name'?error.message:'' }}</p>
    </div>
    <div class="rp-field"><label for="rp-bio">个人简介<span>选填</span></label><small>{{ Array.from(edit.bio.trim()).length }} / 60</small>
      <textarea id="rp-bio" v-model="edit.bio" :aria-invalid="error.field==='bio'" rows="2" placeholder="喜欢哪类书，或最近在读什么？"/>
      <p role="alert">{{ error.field!=='name'?error.message:'' }}</p>
    </div>
    <p class="rp-hint"><Glyph name="info" :size="15"/>头像、昵称和简介对所有人可见。改名后，过往的阅读日志也会显示新昵称。</p>
    <div class="modal-actions"><button type="button" class="pill outline" :disabled="busy" @click="emit('close')">取消</button><button class="pill solid" :disabled="busy">保存修改</button></div>
  </form>
</Sheet>
</template>
