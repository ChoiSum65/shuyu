<script setup lang="ts">
import type {Book} from '@shuyu/client-core'
const {book}=defineProps<{book:Book}>()
const emit=defineEmits<{close:[],saved:[]}>()
const {api,toast}=useAccount()
const photos=ref([...book.photos])
const note=ref(book.note)
const error=ref('')
const working=ref(false)
const saving=ref(false)
async function submit(){
  if(working.value||saving.value)return
  saving.value=true
  try{
    await api('books/'+book.bookNo,'PATCH',{photos:photos.value,note:note.value})
    emit('saved')
    toast('修改已保存')
  }catch(e){error.value=failure(e).message}
  finally{saving.value=false}
}
function cancel(){
  if(working.value||saving.value)return
  for(const id of photos.value)if(!book.photos.includes(id))void api('media/'+id,'DELETE').catch(()=>{})
  emit('close')
}
</script>
<template>
  <Sheet title="编辑书籍" class="volume-edit" :locked="working||saving" @close="cancel">
    <form @submit.prevent="submit">
      <PhotoField v-model="photos" v-model:working="working" :locked="saving" :original="book.photos" :title="book.title" :author="book.author" :cover-key="book.coverKey"/>
      <label>放书寄语 <small>{{Array.from(note.trim()).length}} / 500</small><textarea v-model="note" rows="4" placeholder="想对下一位读者说些什么？" @input="error=''"/></label>
      <p class="book-error" role="alert">{{error}}</p>
      <div class="modal-actions"><button type="button" class="pill outline" @click="cancel">取消</button><button class="pill solid" :disabled="working||saving">保存修改</button></div>
    </form>
  </Sheet>
</template>
