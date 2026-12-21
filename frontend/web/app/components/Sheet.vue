<script setup lang="ts">
defineProps<{title:string,locked?:boolean}>()
const emit=defineEmits<{close:[]}>()
const dialog=ref<HTMLDialogElement>()
let opener: HTMLElement | null
onMounted(()=>{
  opener=document.activeElement instanceof HTMLElement ? document.activeElement : null
  dialog.value?.showModal()
})
onBeforeUnmount(()=>{
  dialog.value?.close()
  if(opener?.isConnected) opener.focus({preventScroll:true})
})
</script>
<template>
  <dialog ref="dialog" :aria-label="title" @cancel.prevent="!locked && emit('close')" @click.self="e=>{if(!locked && e.target===dialog && (e.offsetX<0||e.offsetY<0||e.offsetX>dialog!.clientWidth||e.offsetY>dialog!.clientHeight))emit('close')}">
    <div class="modal-head"><h2>{{ title }}</h2><button aria-label="关闭" :disabled="locked" @click="emit('close')"><Glyph name="close"/></button></div>
    <slot/>
  </dialog>
</template>
