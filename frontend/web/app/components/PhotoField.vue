<script setup lang="ts">
import type {Asset} from '@shuyu/client-core'
const props=defineProps<{title:string,author:string,coverKey?:string|null,locked?:boolean,original?:string[]}>()
const ids=defineModel<string[]>({required:true})
const working=defineModel<boolean>('working',{required:true})
const problem=ref('')
const {session,api,epoch}=useAccount()
const input=ref<HTMLInputElement>()
const replacing=ref(false)
const limit=5*1024*1024
let active=true
onBeforeUnmount(()=>{active=false})
async function compress(file:File):Promise<Blob>{
  if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('请选择 JPG、PNG 或 WebP 图片。')
  if(file.size<=limit)return file
  const bmp=await createImageBitmap(file)
  try{
    const canvas=document.createElement('canvas')
    const ratio=Math.min(1,2400/Math.max(bmp.width,bmp.height))
    canvas.width=Math.max(1,Math.round(bmp.width*ratio))
    canvas.height=Math.max(1,Math.round(bmp.height*ratio))
    const ctx=canvas.getContext('2d')!
    ctx.fillStyle='white'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(bmp,0,0,canvas.width,canvas.height)
    const out=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.86))
    if(!out||out.size>limit)throw Error('压缩后仍超过 5 MB，请换一张照片。')
    return out
  }finally{bmp.close()}
}
function discard(id:string){
  if(!props.original?.includes(id))void api('media/'+id,'DELETE').catch(()=>{})
}
function remove(i:number){
  const id=ids.value[i]!
  ids.value=ids.value.filter(v=>v!==id)
  problem.value=''
  discard(id)
}
async function select(){
  const files=Array.from(input.value?.files||[])
  if(!files.length||working.value)return
  input.value!.value=''
  const replace=replacing.value
  replacing.value=false
  const version=epoch.value
  if(files.length+ids.value.length-(replace?1:0)>3){problem.value='最多上传 3 张实物照。';return}
  working.value=true
  problem.value=''
  const added:string[]=[]
  try{
    for(const file of files){
      const blob=await compress(file)
      if(!active||version!==epoch.value)return
      const result=await $fetch<Asset>('/api/v1/media',{method:'POST',body:blob,headers:{'content-type':blob.type,'x-csrf-token':session.value!.csrf},retry:0})
      added.push(result.id)
    }
    if(!active||version!==epoch.value)return
    if(replace){
      discard(ids.value[0]!)
      ids.value=[...added,...ids.value.slice(1)]
    }else ids.value=[...ids.value,...added]
  }catch(e){
    added.forEach(discard)
    problem.value=(e as {data?:{message?:string}})?.data?.message||(e instanceof Error&&/^(请选择|压缩后)/.test(e.message)?e.message:'无法读取这张图片，请换一张 JPG、PNG 或 WebP 封面。')
  }finally{working.value=false}
}
</script>
<template>
  <aside class="pub-art" aria-label="封面预览">
    <svg class="pub-waves" aria-hidden="true" viewBox="0 0 400 230" fill="none" preserveAspectRatio="none"><path v-for="i in 15" :key="i" :d="'M-10 '+(15+i*13)+'C115 '+(114+i*6)+',216 '+(-5+i*14)+',412 '+(57+i*8)"/></svg>
    <svg class="pub-birds" aria-hidden="true" width="70" height="46" viewBox="0 0 70 46" fill="none"><path d="M19 13q13 -2 19 6Q43 9 57 6M8 32q9 -2 14 3 3 -6 11 -7" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>
    <label class="pub-art-label" @click="($event.target!==input) && (replacing=ids.length===3)">
      <span class="pub-preview"><BookCover :book="{title,author,coverKey,photos:ids}"/></span>
      <input ref="input" :disabled="working||locked" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="添加或更换图书封面" @change="select"/>
      <span class="pub-upload"><Glyph name="photo"/>{{ working?'处理中…':ids.length===3?'更换封面':ids.length?'添加实物照':coverKey?'更换封面':'上传封面' }}</span>
      <span class="pub-tip">{{ids.length?'首张用作封面 · '+ids.length+' / 3':coverKey?'已匹配书目封面':title?'已根据书名生成封面':'未上传时，自动生成封面'}}</span>
    </label>
    <div v-if="ids.length" class="photo-list">
      <div v-for="(id,i) in ids" :key="id">
        <button type="button" :disabled="working||locked" :aria-label="'设第 '+(i+1)+' 张为封面'" @click="ids=[id,...ids.filter(v=>v!==id)]"><img :src="'/api/v1/media/'+id+'?thumb=true'" alt=""/></button>
        <button class="remove-photo" type="button" :disabled="working||locked" :aria-label="i===0?'移除上传的封面':'移除照片 '+(i+1)" @click="remove(i)"><Glyph name="close" :size="12"/></button>
      </div>
      <button v-if="ids.length<3" type="button" class="text-link" :disabled="working||locked" @click="replacing=true;input?.click()">更换封面</button>
    </div>
    <p class="photo-risk">{{ ids.length?'照片将公开，请检查联系方式、二维码和水印。':'可选 1–3 张 JPG、PNG 或 WebP，每张限 5 MB。' }}</p>
    <p v-if="problem" role="alert">{{problem}}</p>
  </aside>
</template>
